import {
  Bot, Box, Brain, Camera, ChartColumn, Coins, CreditCard, Globe, Handshake, House, Images, Landmark, Megaphone,
  MessageCircleMore, MessageSquareText, Mic, PenLine, Phone, Repeat, Rocket, ScanSearch, Settings, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal,
  Smartphone, Sparkles, Store, Target, TrendingUp, Upload, UserRound, UsersRound,
} from 'lucide-react';

// `perm`: shown when the member has any of these permissions (the server enforces them too). `owner`: owner only.
export const NAV = [
  { section: 'Sales' },
  { to: '/', label: 'Dashboard', icon: House, end: true },
  { to: '/conversations', label: 'WhatsApp conversations', icon: MessageCircleMore, badge: 'attention', perm: ['customers'] },
  { to: '/ai-conversations', label: 'AI conversations', icon: Bot, perm: ['customers'] },
  { to: '/handover', label: 'Human takeover', icon: UserRound, badge: 'handovers', perm: ['customers'] },
  { to: '/orders', label: 'Orders & payments', icon: ShoppingCart, badge: 'payments', perm: ['orders', 'approve_payments', 'dispatch'] },
  { to: '/wholesale', label: 'Wholesale leads', icon: Handshake, badge: 'leads', perm: ['customers'] },
  { section: 'Inventory' },
  { to: '/products', label: 'Inventory', icon: Box, end: true },
  { to: '/products/retail', label: 'Retail inventory', icon: ShoppingBag },
  { to: '/products/wholesale', label: 'Wholesale inventory', icon: Store },
  { to: '/inventory/import', label: 'Bulk CSV import', icon: Upload, perm: ['inventory'] },
  { to: '/media', label: 'Product media library', icon: Images, perm: ['inventory'] },
  { to: '/social', label: 'Social media import', icon: Smartphone, perm: ['inventory'] },
  { to: '/stock', label: 'Stock history', icon: Repeat, perm: ['inventory', 'analytics', 'orders'] },
  { section: 'AI studio', perm: ['inventory', 'marketing'] },
  { to: '/autopilot', label: 'Social autopilot', icon: Rocket, perm: ['marketing'] },
  { to: '/studio', label: 'Studio photos', icon: Camera, perm: ['inventory'] },
  { to: '/ai/analyzer', label: 'AI image analyzer', icon: ScanSearch, perm: ['inventory'] },
  { to: '/marketing', label: 'Marketing agent', icon: PenLine, perm: ['inventory', 'marketing'] },
  { to: '/campaigns', label: 'WhatsApp campaigns', icon: Megaphone, perm: ['marketing'] },
  { section: 'Meta ads', perm: ['ads'] },
  { to: '/ads', label: 'Ads overview', icon: ChartColumn, end: true, perm: ['ads'] },
  { to: '/ads/accounts', label: 'Meta accounts', icon: Landmark, perm: ['ads'] },
  { to: '/ads/campaigns', label: 'Campaigns & ads', icon: Target, perm: ['ads'], also: ['/ads/ad-sets', '/ads/ads', '/ads/creatives'] },
  { to: '/ads/numbers', label: 'Numbers & leads', icon: Phone, perm: ['ads'], also: ['/ads/leads'] },
  { to: '/ads/profit', label: 'Profit & budget', icon: Coins, perm: ['ads'], also: ['/ads/budget'] },
  { to: '/ads/director', label: 'AI director & reports', icon: Brain, perm: ['ads'], also: ['/ads/memory', '/ads/reports'] },
  { to: '/ads/settings', label: 'Ads settings', icon: SlidersHorizontal, perm: ['ads'] },
  { section: 'CRM' },
  { to: '/customers', label: 'Customers CRM', icon: UsersRound, perm: ['customers'] },
  { to: '/analytics', label: 'Sales analytics', icon: TrendingUp, perm: ['analytics'] },
  { section: 'Configuration' },
  { to: '/shop-admin', label: 'Online shop', icon: Globe, perm: ['shop'] },
  { to: '/settings/payment', label: 'Payments & orders', icon: CreditCard, perm: ['payment_settings', 'ai_settings'] },
  { to: '/settings/voice', label: 'Voice agent', icon: Mic, perm: ['voice_settings', 'ai_settings'] },
  { to: '/settings/ai', label: 'AI settings', icon: Sparkles, perm: ['ai_settings'] },
  { to: '/settings/automation', label: 'Automation', icon: Settings, perm: ['ai_settings'] },
  { to: '/settings/whatsapp', label: 'WhatsApp accounts', icon: MessageSquareText, perm: ['ai_settings'] },
  { to: '/team', label: 'Team & permissions', icon: ShieldCheck, owner: true },
];

/** The menu entry a page belongs to: the longest path that fits. */
export function navFor(path) {
  const fits = (p) => path === p || (p !== '/' && path.startsWith(`${p}/`));
  return NAV.filter((n) => n.to && [n.to, ...(n.also || [])].some(fits)).sort((a, b) => b.to.length - a.to.length)[0] || null;
}
