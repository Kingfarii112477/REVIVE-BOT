import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { api } from './lib/api.js';
import { Layout } from './components/Layout.jsx';
import { Spinner } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Conversations from './pages/Conversations.jsx';
import AIConversations from './pages/AIConversations.jsx';
import Handover from './pages/Handover.jsx';
import Customers from './pages/Customers.jsx';
import Products from './pages/Products.jsx';
import ImportCsv from './pages/ImportCsv.jsx';
import ImageAnalyzer from './pages/ImageAnalyzer.jsx';
import Marketing from './pages/Marketing.jsx';
import MediaLibrary from './pages/MediaLibrary.jsx';
import Orders from './pages/Orders.jsx';
import Wholesale from './pages/Wholesale.jsx';
import Analytics from './pages/Analytics.jsx';
import AISettings from './pages/AISettings.jsx';
import AutomationSettings from './pages/AutomationSettings.jsx';
import WhatsAppAccounts from './pages/WhatsAppAccounts.jsx';
import Campaigns from './pages/Campaigns.jsx';
import StockHistory from './pages/StockHistory.jsx';
import PaymentSettings from './pages/PaymentSettings.jsx';
import VoiceSettings from './pages/VoiceSettings.jsx';
import SocialMedia from './pages/SocialMedia.jsx';
import Team from './pages/Team.jsx';
import ShopAdmin from './pages/ShopAdmin.jsx';
import { can } from './lib/format.js';
import { AdminContext } from './lib/admin.js';
import { AccountsProvider } from './lib/accounts.jsx';

// Loaded only when someone opens it, so the rest of the dashboard stays small.
const Autopilot = lazy(() => import('./pages/Autopilot.jsx'));
const Studio = lazy(() => import('./pages/Studio.jsx'));
const MetaAds = lazy(() => import('./pages/MetaAds.jsx'));

export default function App() {
  const [admin, setAdmin] = useState(undefined);
  useEffect(() => {
    api.get('/auth/me').then((d) => setAdmin(d.admin)).catch(() => setAdmin(null));
    const out = () => setAdmin(null);
    window.addEventListener('revive:logout', out);
    return () => window.removeEventListener('revive:logout', out);
  }, []);
  if (admin === undefined) return <Spinner />;
  if (!admin) return <Login onLogin={setAdmin} />;
  return (
    <AdminContext.Provider value={admin}>
    <AccountsProvider>
    <Routes>
      <Route element={<Layout admin={admin} onLogout={() => setAdmin(null)} />}>
        <Route index element={<Overview />} />
        <Route path="conversations" element={<Conversations />} />
        <Route path="conversations/:id" element={<Conversations />} />
        <Route path="ai-conversations" element={<AIConversations />} />
        <Route path="handover" element={<Handover />} />
        <Route path="customers" element={<Customers />} />
        <Route path="products" element={<Products key="all" view="all" />} />
        <Route path="products/retail" element={<Products key="retail" view="retail" />} />
        <Route path="products/wholesale" element={<Products key="wholesale" view="wholesale" />} />
        <Route path="products/drafts" element={<Products key="drafts" view="drafts" />} />
        <Route path="products/archived" element={<Products key="archived" view="archived" />} />
        <Route path="social" element={<SocialMedia />} />
        <Route path="inventory/import" element={<ImportCsv />} />
        <Route path="ai/analyzer" element={<ImageAnalyzer />} />
        <Route path="autopilot" element={<Suspense fallback={<Spinner />}><Autopilot admin={admin} /></Suspense>} />
        <Route path="studio" element={<Suspense fallback={<Spinner />}><Studio /></Suspense>} />
        <Route path="marketing" element={<Marketing />} />
        <Route path="media" element={<MediaLibrary />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="stock" element={<StockHistory />} />
        <Route path="orders" element={<Orders />} />
        <Route path="wholesale" element={<Wholesale />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="settings/ai" element={<AISettings />} />
        <Route path="settings/automation" element={<AutomationSettings />} />
        <Route path="settings/whatsapp" element={<WhatsAppAccounts />} />
        <Route path="settings/payment" element={<PaymentSettings />} />
        <Route path="settings/voice" element={<VoiceSettings />} />
        {can(admin, 'ads') && ['ads', 'ads/:page', 'ads/:page/:id'].map((path) => <Route key={path} path={path} element={<Suspense fallback={<Spinner />}><MetaAds /></Suspense>} />)}
        <Route path="shop-admin" element={<ShopAdmin />} />
        <Route path="shop-admin/:tab" element={<ShopAdmin />} />
        <Route path="team" element={<Team />} />
        <Route path="*" element={<Overview />} />
      </Route>
    </Routes>
    </AccountsProvider>
    </AdminContext.Provider>
  );
}
