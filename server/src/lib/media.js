/**
 * Cloudinary delivery-URL helpers. Transformations are applied on Cloudinary's CDN,
 * so originals stay untouched and nothing large is stored in the database.
 */
const CLD_IMAGE = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;

export function cloudinaryImage(url, transformation) {
  const m = CLD_IMAGE.exec(url || '');
  return m ? `${m[1]}${transformation}/${m[2]}` : url;
}

/** WhatsApp accepts JPEG/PNG images up to 5 MB: convert and cap size (webp/heic uploads included). */
export const whatsappImageUrl = (url) => cloudinaryImage(url, 'c_limit,w_1600,h_1600,q_auto:good,f_jpg');
/** Smaller copy for AI analysis. */
export const analysisImageUrl = (url) => cloudinaryImage(url, 'c_limit,w_1024,h_1024,q_auto,f_jpg');

/**
 * WhatsApp-ready video: H.264 baseline + AAC MP4, at most 720x1280, ~1 Mbit/s and 90 s,
 * which keeps it under WhatsApp's 16 MB video limit.
 */
export const VIDEO_TRANSFORMATION = 'du_90,c_limit,w_720,h_1280,vc_h264:baseline,ac_aac,br_1m';
/** Videos of the shop app: the hero loops silently, a section video has sound. */
export const SHOP_VIDEO = {
  hero: 'du_30,c_limit,w_720,h_1280,vc_h264:baseline,ac_none,br_1m',
  section: VIDEO_TRANSFORMATION,
};
export const VIDEO_FORMATS = ['mp4', 'mov', 'webm', '3gp', 'm4v', 'avi', 'mkv'];

export function cloudinaryVideoUrls(cloudName, publicId, format) {
  const base = `https://res.cloudinary.com/${cloudName}/video/upload`;
  return {
    url: `${base}/${VIDEO_TRANSFORMATION}/${publicId}.mp4`,
    original_url: `${base}/${publicId}.${format}`,
    thumbnail_url: `${base}/so_1,c_fill,w_480,h_480,q_auto,f_jpg/${publicId}.jpg`,
  };
}
