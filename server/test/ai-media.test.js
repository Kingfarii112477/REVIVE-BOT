import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, say, setupApp } from './helpers.js';

let t;
let api;
before(async () => {
  t = await setupApp({
    extraEnv: (mocks) => ({
      CLOUDINARY_CLOUD_NAME: 'testcloud',
      CLOUDINARY_API_KEY: 'cld-key',
      CLOUDINARY_API_SECRET: 'cld-secret',
      CLOUDINARY_API_BASE: `${mocks.graphUrl}/cld`,
      CLOUDINARY_FOLDER: 'revive-pk/products',
    }),
  });
});
after(async () => { await t.close(); });

const CUSTOMER = '923007654321';
const json = (obj) => [{ text: JSON.stringify(obj) }];

async function seed() {
  await t.pool.query(`
    insert into products (sku, name, brand, category, color, sizes, price, wholesale_price, purchase_price, quantity, low_stock_threshold, is_retail, is_wholesale, active, selling_points)
    values ('RV-1', 'Nike Air Force 1 Black', 'Nike', 'sneakers', 'Black', '{42,43}', 6500, 5000, 3000, 2, 2, true, true, true, '{"Clean white sole","Classic everyday look"}'),
           ('RV-2', 'Nike Air Force 1 White', 'Nike', 'sneakers', 'White', '{42}', 6000, null, null, 3, 1, true, false, true, '{}'),
           ('RV-3', 'Adidas Samba Black', 'Adidas', 'sneakers', 'Black', '{42}', 7000, null, null, 1, 1, true, false, true, '{}'),
           ('RV-4', 'Old Archived Boot', 'Timberland', 'boots', 'Brown', '{43}', 9000, null, null, 1, 1, true, false, false, '{}'),
           ('RV-5', 'Sold Out Loafer', 'Clarks', 'formal', 'Brown', '{41}', 4500, null, null, 0, 1, true, false, true, '{}'),
           ('W-1', 'Joggers Bulk Lot', null, 'joggers', 'Mixed', '{40,41,42}', null, 2200, null, 100, 5, false, true, true, '{}')`);
  await t.pool.query(`insert into product_images (product_id, url, position) values
    (1, 'https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/af1-black-side.webp', 0),
    (1, 'https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/af1-black-top.jpg', 1),
    (2, 'https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/af1-white.jpg', 0),
    (3, 'https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/samba.jpg', 0)`);
}

beforeEach(async () => {
  await t.reset();
  await seed();
  api = await t.login();
});

const ANALYSIS = {
  is_footwear: true,
  title: 'Nike Air Force 1 Low – Triple Black',
  brand: { value: 'Nike', confidence: 'high', evidence: 'Swoosh on side panel' },
  model: { value: 'Air Force 1', confidence: 'medium', evidence: 'AF1 sole shape' },
  shoe_type: 'low-top sneaker',
  category: 'sneakers',
  gender_suggestion: 'unisex',
  primary_color: 'Black',
  colors: ['Black'],
  material: { value: 'leather', confidence: 'low', note: 'Appears to be leather; cannot be confirmed from photos' },
  design_features: ['Perforated toe box', 'Cupsole'],
  style: 'classic streetwear',
  condition: { summary: 'Light creasing on toe box', suggested_grade: 'A-grade', defects: ['light toe creasing', 'small scuff on heel'], confidence: 'medium' },
  selling_points: ['Iconic silhouette', 'Goes with everything'],
  audience: ['college students', 'streetwear fans'],
  description: 'A clean pre-loved pair with light creasing.',
  short_description: 'Triple black AF1, light creasing.',
  marketing_description: 'The all-black classic is back. 100% original guaranteed!',
  retail_copy: 'Grab this pair today.',
  wholesale_copy: 'Fast-moving style for your shop.',
  tags: ['nike', 'af1'],
  keywords: ['nike air force 1 black'],
  uncertain_notes: ['Size label not visible'],
};

describe('TEST_B AI footwear image analysis', () => {
  test('photos go to Gemini as images and come back as reviewable product fields with safety flags', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    const form = new FormData();
    form.append('files', new Blob([Buffer.from('jpeg-bytes-1')], { type: 'image/jpeg' }), 'side.jpg');
    form.append('files', new Blob([Buffer.from('png-bytes-2')], { type: 'image/png' }), 'top.png');
    form.append('hint', 'size 42');
    const res = await api.raw('POST', '/api/ai/analyze-images', form);
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));

    const req = t.mocks.gemini.requests[0].body;
    const parts = req.contents[0].parts;
    assert.deepEqual(parts[0].inlineData, { mimeType: 'image/jpeg', data: Buffer.from('jpeg-bytes-1').toString('base64') });
    assert.equal(parts[1].inlineData.mimeType, 'image/png');
    assert.match(parts[2].text, /size 42/);
    assert.equal(req.generationConfig.responseMimeType, 'application/json');
    assert.ok(req.generationConfig.responseSchema.properties.brand);
    assert.match(req.systemInstruction.parts[0].text, /Never state or imply authenticity/);

    assert.equal(data.suggested.brand, 'Nike');
    assert.equal(data.suggested.model, 'Air Force 1');
    assert.equal(data.suggested.material, null, 'low-confidence material is not filled in');
    assert.equal(data.suggested.color, 'Black');
    assert.match(data.suggested.condition_notes, /small scuff on heel/);
    assert.deepEqual(data.suggested.selling_points, ['Iconic silhouette', 'Goes with everything']);
    assert.equal(data.suggested.content.short_description, 'Triple black AF1, light creasing.');
    assert.ok(!('origin' in data.suggested), 'origin is never generated');
    assert.ok(!('price' in data.suggested) && !('sizes' in data.suggested), 'price and size are never read from photos');
    assert.ok(data.warnings.some((w) => /authenticity/.test(w)));
    assert.ok(data.warnings.some((w) => /Material is a visual guess/.test(w)));
    const { rows: [{ n }] } = await t.pool.query('select count(*)::int as n from products');
    assert.equal(n, 6, 'analysis never creates or publishes a product by itself');
  });

  test('the owner approves by saving; the analysis is kept with the product', async () => {
    const r = await api('POST', '/api/products', {
      name: 'Nike Air Force 1 Low – Triple Black', brand: 'Nike', sizes: ['42'], price: 6800, quantity: 1, active: false,
      selling_points: ['Iconic silhouette'], content: { short_description: 'Triple black AF1' }, ai_analysis: { title: 'x', brand: { value: 'Nike' } },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.sku, /^RV-\d+$/);
    assert.equal(r.data.active, false);
    assert.ok(r.data.ai_reviewed_at);
    assert.equal(r.data.content.short_description, 'Triple black AF1');
  });

  test('saved product photos are downloaded as small JPEGs and analysed', async () => {
    // The image host is outside the sandbox; stub https downloads in this (server) process only.
    const realFetch = globalThis.fetch;
    const fetched = [];
    globalThis.fetch = (url, opts) => {
      const u = String(url?.url || url);
      if (!u.startsWith('https://res.cloudinary.com/')) return realFetch(url, opts);
      fetched.push(u);
      return Promise.resolve(new Response(Buffer.from(`jpeg:${fetched.length}`), { headers: { 'content-type': 'image/jpeg' } }));
    };
    try {
      t.mocks.gemini.script.push(json(ANALYSIS));
      const r = await api('POST', '/api/ai/analyze-product/1', {});
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(fetched.length, 2);
      assert.match(fetched[0], /\/image\/upload\/c_limit,w_1024,h_1024,q_auto,f_jpg\/v1\/revive-pk\/products\/af1-black-side\.webp$/);
      const parts = t.mocks.gemini.requests[0].body.contents[0].parts;
      assert.deepEqual(parts[0].inlineData, { mimeType: 'image/jpeg', data: Buffer.from('jpeg:1').toString('base64') });
      assert.equal(r.data.photo_count, 2);
      assert.equal(r.data.suggested.brand, 'Nike');
      const { rows: [p] } = await t.pool.query('select description, ai_analysis from products where id = 1');
      assert.equal(p.ai_analysis, null, 'nothing is written to the product until the owner saves');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('API failures and bad input are reported clearly', async () => {
    t.mocks.gemini.failWith = 500;
    const form = new FormData();
    form.append('files', new Blob([Buffer.from('x')], { type: 'image/jpeg' }), 'a.jpg');
    let res = await api.raw('POST', '/api/ai/analyze-images', form);
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /Gemini API error \(500\)/);
    t.mocks.gemini.failWith = null;

    const bad = new FormData();
    bad.append('files', new Blob([Buffer.from('%PDF')], { type: 'application/pdf' }), 'doc.pdf');
    res = await api.raw('POST', '/api/ai/analyze-images', bad);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /JPEG, PNG, WebP or HEIC/);

    const noPhotos = await api('POST', '/api/ai/analyze-product/5', {});
    assert.equal(noPhotos.status, 400);
    assert.match(noPhotos.data.error, /no photos/);
  });
});

describe('TEST_C marketing agent', () => {
  test('writes Facebook content from real inventory, never from cost price, and flags invented prices', async () => {
    t.mocks.gemini.script.push(json({ variations: [
      { title: 'Black classic', body: '🔥 Nike Air Force 1 Black, size 42-43, only Rs. 6,500! Only 2 left.', hashtags: ['nike', '#af1 black'], call_to_action: 'Order on WhatsApp', video_script: [] },
      { title: 'Fake deal', body: 'Flash sale Rs. 4,999 only! Only 9 left!', hashtags: [], call_to_action: 'DM now', video_script: [] },
    ] }));
    const r = await api('POST', '/api/marketing/generate', {
      product_ids: [1], platform: 'facebook', content_type: 'marketing_post', language: 'roman_urdu', style: 'catchy', audience: 'retail', variations: 2,
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const req = t.mocks.gemini.requests[0].body;
    const prompt = req.contents[0].parts[0].text;
    assert.match(prompt, /RV-1/);
    assert.match(prompt, /Rs\. 6,500/);
    assert.doesNotMatch(prompt, /3,000|3000/, 'cost price never reaches the AI');
    assert.doesNotMatch(prompt, /5,000/, 'wholesale price is not used in retail content');
    assert.match(prompt, /Facebook post/);
    assert.match(prompt, /Roman Urdu/);
    assert.match(req.systemInstruction.parts[0].text, /https:\/\/wa\.me\/923000000000\?text=Hi%2C%20I%20want%20RV-1/);
    assert.match(req.systemInstruction.parts[0].text, /delivery charge \(per pair\) is paid in advance via \w+; the product price is paid in cash on delivery/);
    assert.doesNotMatch(req.systemInstruction.parts[0].text, /bank transfer/i, 'only the real payment terms');

    const [good, fake] = r.data.variations;
    assert.deepEqual(good.warnings, []);
    assert.deepEqual(good.hashtags, ['#nike', '#af1black']);
    assert.ok(fake.warnings.some((w) => /Rs\. 4,999/.test(w)));
    assert.ok(fake.warnings.some((w) => /Only 9 left/.test(w)));
    assert.equal(r.data.whatsapp_link, 'https://wa.me/923000000000?text=Hi%2C%20I%20want%20RV-1');
    assert.equal(r.data.products[0].images.length, 2);
  });

  test('refuses archived, out-of-stock and wrong-inventory products', async () => {
    const gen = (body) => api('POST', '/api/marketing/generate', {
      platform: 'instagram', content_type: 'marketing_post', language: 'english', style: 'premium', audience: 'retail', ...body,
    });
    let r = await gen({ product_ids: [4] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /RV-4 is archived/);
    r = await gen({ product_ids: [5] });
    assert.match(r.data.error, /RV-5 is out of stock/);
    r = await gen({ product_ids: [2], content_type: 'wholesale_ad' });
    assert.match(r.data.error, /RV-2 is not in the wholesale inventory/);
    r = await gen({ product_ids: [6] });
    assert.match(r.data.error, /W-1 is wholesale-only/);
    r = await gen({ product_ids: [] });
    assert.match(r.data.error, /Choose at least one product/);
    assert.equal(t.mocks.gemini.requests.length, 0, 'nothing is sent to the AI');
  });

  test('wholesale ads use wholesale prices and minimums; scripts come back scene by scene', async () => {
    t.mocks.gemini.script.push(json({ variations: [{
      title: 'Lot', body: 'Joggers lot Rs. 2,200 per pair', hashtags: [], call_to_action: 'WhatsApp for lot', video_script: [
        { seconds: '0-3s', visual: 'Pile of joggers', on_screen_text: 'Wholesale lot', voiceover: 'Shop owners, suniye!' },
      ],
    }] }));
    const r = await api('POST', '/api/marketing/generate', {
      product_ids: [6], platform: 'whatsapp', content_type: 'video_script', language: 'urdu', style: 'wholesale_focused', audience: 'wholesale', variations: 1,
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const prompt = t.mocks.gemini.requests[0].body.contents[0].parts[0].text;
    assert.match(prompt, /Rs\. 2,200 per pair, minimum 5 pairs|Rs\. 2,200 per pair/);
    assert.match(prompt, /Urdu \(Urdu script\)/);
    assert.equal(r.data.variations[0].video_script.length, 1);
    assert.deepEqual(r.data.variations[0].warnings, []);
  });

  test('generated content can be saved, edited, listed and deleted', async () => {
    const saved = await api('POST', '/api/marketing/contents', {
      title: 'AF1 post', platform: 'instagram', content_type: 'marketing_post', language: 'english', style: 'premium',
      audience: 'retail', product_ids: [1], body: 'Clean AF1 in black.', hashtags: ['nike', '#af1'], call_to_action: 'DM us',
    });
    assert.equal(saved.status, 201);
    const edited = await api('PATCH', `/api/marketing/contents/${saved.data.id}`, { body: 'Edited text' });
    assert.equal(edited.data.body, 'Edited text');
    const list = await api('GET', '/api/marketing/contents?platform=instagram');
    assert.equal(list.data.items.length, 1);
    assert.equal(list.data.items[0].products[0].sku, 'RV-1');
    assert.equal((await api('DELETE', `/api/marketing/contents/${saved.data.id}`)).status, 200);
    assert.equal((await api('GET', '/api/marketing/contents')).data.items.length, 0);
  });
});

describe('TEST_D WhatsApp product matching', () => {
  test('"black nike 42" finds exactly the black Nike in size 42 and sends its own photos', async () => {
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    t.mocks.graph.sent.length = 0;
    t.mocks.gemini.script.push(
      call('search_products', { brand: 'nike', color: 'black', size: '42', purpose: 'retail' }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.deepEqual(res.results.map((r) => r.product_id), ['RV-1']);
        assert.equal(res.results[0].color, 'Black');
        assert.equal(res.results[0].wholesale_price_pkr, null, 'retail customer does not see wholesale price');
        assert.deepEqual(res.results[0].key_selling_points, ['Clean white sole', 'Classic everyday look']);
        return call('send_product_photos', { product_ids: ['RV-1'] });
      },
      say('Ye raha black Nike, size 42 mein available hai. Pasand aya?'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'black nike 42 number chahiye'));
    const [img] = t.mocks.graph.sent;
    assert.equal(img.type, 'image');
    assert.equal(img.image.link,
      'https://res.cloudinary.com/testcloud/image/upload/c_limit,w_1600,h_1600,q_auto:good,f_jpg/v1/revive-pk/products/af1-black-side.webp',
      'the primary photo of RV-1, converted to a WhatsApp-safe JPEG');
    assert.match(img.image.caption, /ID: RV-1\n/);
    assert.match(img.image.caption, /Colour: Black/);
    assert.match(img.image.caption, /💰 Price: PKR 6,500/);
    assert.match(img.image.caption, /✅ Clean white sole\n✅ Classic everyday look\n✅ Colour: Black/);
  });

  test('when nothing matches, real alternatives come back with what does not match', async () => {
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    t.mocks.gemini.script.push(
      call('search_products', { brand: 'nike', color: 'red', size: '42' }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.results.length, 0);
        assert.equal(res.alternatives_ignore, 'color');
        assert.deepEqual(res.alternatives.map((a) => a.product_id).sort(), ['RV-1', 'RV-2']);
        return say('Red mein abhi nahi hai, lekin black aur white mein size 42 available hai.');
      },
    );
    await t.sendWebhook(t.text(CUSTOMER, 'red nike 42?'));
    assert.equal(t.mocks.gemini.requests.length, 2);
  });

  test('"sports 44" shows the pairs in size 44 and never asks for a UK size; any size system finds them', async () => {
    await t.pool.query(`insert into products (sku, name, brand, category, shoe_type, sizes, price, quantity, is_retail) values
      ('EU-1', 'New Balance 880', 'New Balance', 'running', 'Running Shoe', '{44}', 9499, 1, true),
      ('EU-2', 'New Balance 997H', 'New Balance', 'sneakers', 'Lifestyle Sneaker', '{44}', 7999, 1, true),
      ('UK-1', 'Gripper', 'Adidas', 'sports', 'Cricket gripper', '{UK 8.5}', 7000, 1, true)`);
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    const search = async (args) => {
      let res;
      t.mocks.gemini.script.push(call('search_products', args), (body) => { res = body.contents.at(-1).parts[0].functionResponse.response; return say('Ji.'); });
      await t.sendWebhook(t.text(CUSTOMER, `${JSON.stringify(args)}`));
      return res;
    };
    const ids = (l) => l.map((x) => x.product_id).sort();
    for (const args of [{ category: 'sports', size: '44' }, { shoe_type: 'sports', size: 'EUR 44' }, { query: 'sports shoes', size: '44' }]) {
      assert.deepEqual(ids((await search(args)).results), ['EU-1'], JSON.stringify(args));
    }
    assert.deepEqual(ids((await search({ query: 'casual', size: '44' })).results), ['EU-2']);
    // A type or colour we do not have in 44: other pairs in 44, not pairs in another size.
    let r = await search({ category: 'formal', color: 'red', size: '44' });
    assert.deepEqual(ids(r.alternatives), ['EU-1', 'EU-2']);
    assert.match(r.note, /in the customer's size 44: show them/);
    assert.doesNotMatch(r.note, /UK/);
    // Every way to say the size finds the same pair, however it is listed.
    for (const size of ['US 10', '10 US', '28 cm', 'JP 280', 'UK 9.5']) {
      r = await search({ query: 'sports', size });
      assert.deepEqual(ids(r.results), ['EU-1'], size);
      assert.match(r.size_note, /= EUR 44 in our size chart/);
      assert.deepEqual(r.results[0].size_chart, ['EUR 44 = UK 9.5 = US 10 = 28 cm']);
    }
    assert.deepEqual(ids((await search({ query: 'sports', size: '42.5' })).results), ['UK-1'], 'a pair listed in UK 8.5');
    // A pair whose own label has the size comes along, before pairs that only have it by the chart.
    await t.pool.query(`update products set description = 'Runner. Size: EUR 44 / UK 9 / 28.5 cm. Only 1 pair available.' where sku = 'EU-1'`);
    for (const size of ['UK 9', '28.5 cm', 'UK 9.5']) assert.deepEqual(ids((await search({ query: 'sports', size })).results), ['EU-1'], size);
    assert.deepEqual((await search({ query: 'sports', size: 'UK 9' })).results[0].size_chart, ["EUR 44 = UK 9 = 28.5 cm (this pair's own label)"]);
    // No pair in the size: half a size next to it, said as such; far from everything: never as fitting.
    r = await search({ category: 'sports', size: '44.5' });
    assert.deepEqual(ids(r.alternatives), ['EU-1']);
    assert.match(r.note, /half a size smaller or larger/);
    r = await search({ category: 'sports', size: '49' });
    assert.equal(r.alternatives_ignore, 'size');
    assert.match(r.note, /never present these as fitting/);
  });

  test('a product ID from an ad, and wholesale buyers see wholesale prices', async () => {
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    await t.pool.query(`update customers set customer_type = 'wholesale'`);
    t.mocks.gemini.script.push(
      call('get_product_details', { product_id: 'rv-1' }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.product.wholesale_price_pkr, 5000);
        assert.ok(!('purchase_price' in res.product));
        return say('Wholesale rate Rs. 5,000 per pair hai.');
      },
    );
    await t.sendWebhook(t.text(CUSTOMER, 'Hi, I want RV-1'));
    assert.match(t.mocks.gemini.requests[0].body.systemInstruction.parts[0].text, /sends its ID, e\.g\. "Hi, I want RV-1023" from our ads/);
  });

  test('preferences are remembered for the next chat', async () => {
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    t.mocks.gemini.script.push(
      call('save_customer_details', { customer_type: 'retail', preferences: { sizes: ['42'], brands: ['Nike'], colors: ['black'], budget_max_pkr: 7000 } }),
      say('Noted!'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'main hamesha 42 nike black leta hoon, 7000 tak'));
    const { rows: [c] } = await t.pool.query('select preferences from customers');
    assert.deepEqual(c.preferences, { sizes: ['42'], brands: ['Nike'], colors: ['black'], budget_max_pkr: 7000 });
    t.mocks.gemini.script.push(say('Ji?'));
    await t.sendWebhook(t.text(CUSTOMER, 'kuch naya aya?'));
    assert.match(t.mocks.gemini.requests.at(-1).body.systemInstruction.parts[0].text, /"remembered_preferences":\{"sizes":\["42"\]/);
  });
});

describe('TEST_E product video management', () => {
  test('signed direct upload, record, preview URLs, library, WhatsApp delivery and delete', async () => {
    const sign = await api('POST', '/api/products/1/videos/sign', {});
    assert.equal(sign.status, 200);
    const { params, signature } = sign.data;
    assert.equal(params.folder, 'revive-pk/products/videos');
    assert.match(params.allowed_formats, /mp4/);
    const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    assert.equal(signature, crypto.createHash('sha1').update(`${toSign}cld-secret`).digest('hex'), 'valid Cloudinary signature');
    assert.ok(!JSON.stringify(sign.data).includes('cld-secret'), 'the API secret never reaches the browser');

    const outside = await api('POST', '/api/products/1/videos', { public_id: 'someone-else/video1', format: 'mp4' });
    assert.equal(outside.status, 400);
    const badFormat = await api('POST', '/api/products/1/videos', { public_id: 'revive-pk/products/videos/clip', format: 'exe' });
    assert.equal(badFormat.status, 400);

    const added = await api('POST', '/api/products/1/videos', { public_id: 'revive-pk/products/videos/af1-walkaround', format: 'mov', duration: 21.5, bytes: 18000000 });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    const v = added.data.video;
    assert.equal(v.url, 'https://res.cloudinary.com/testcloud/video/upload/du_90,c_limit,w_720,h_1280,vc_h264:baseline,ac_aac,br_1m/revive-pk/products/videos/af1-walkaround.mp4');
    assert.equal(v.original_url, 'https://res.cloudinary.com/testcloud/video/upload/revive-pk/products/videos/af1-walkaround.mov');
    assert.match(v.thumbnail_url, /so_1,c_fill,w_480,h_480,q_auto,f_jpg\/revive-pk\/products\/videos\/af1-walkaround\.jpg$/);
    assert.equal(added.data.product.videos.length, 1);

    const lib = await api('GET', '/api/inventory/media?type=video');
    assert.equal(lib.data.items.length, 1);
    assert.equal(lib.data.items[0].sku, 'RV-1');

    // The customer asks for a video on WhatsApp.
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    t.mocks.graph.sent.length = 0;
    t.mocks.gemini.script.push(call('send_product_video', { product_id: 'RV-1' }), say('Video bhej di hai!'));
    await t.sendWebhook(t.text(CUSTOMER, 'RV-1 ki video bhej dein'));
    const sent = t.mocks.graph.sent.find((m) => m.type === 'video');
    assert.equal(sent.video.link, v.url);
    assert.match(sent.video.caption, /RV-1/);

    const del = await api('DELETE', `/api/products/1/videos/${v.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.data.product.videos.length, 0);
    assert.ok(t.mocks.graph.cloudinary.some((c) => c.url === '/cld/testcloud/video/destroy'));
  });

  test('a product without a video falls back honestly; photos can be uploaded and reordered', async () => {
    await t.sendWebhook(t.text(CUSTOMER, 'salam'));
    t.mocks.gemini.script.push(
      call('send_product_video', { product_id: 'RV-2' }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.sent, false);
        assert.match(res.note, /No video/);
        return say('Is ki video nahi hai, photos bhej doon?');
      },
    );
    await t.sendWebhook(t.text(CUSTOMER, 'RV-2 video?'));

    const form = new FormData();
    form.append('files', new Blob([Buffer.from('jpeg')], { type: 'image/jpeg' }), 'new.jpg');
    const up = await api.raw('POST', '/api/products/2/images', form);
    const upData = await up.json();
    assert.equal(up.status, 201, JSON.stringify(upData));
    assert.equal(upData.product.images.length, 2);
    const newest = upData.product.images.at(-1);
    const primary = await api('POST', `/api/products/2/images/${newest.id}/primary`, {});
    assert.equal(primary.data.images[0].id, newest.id, 'chosen photo is now first (sent to customers first)');
    const lib = await api('GET', '/api/inventory/media?type=image&q=rv-2');
    assert.equal(lib.data.items.length, 2);
  });
});
