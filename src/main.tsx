import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './app/App';
import { installDashboardFetchInterceptor } from './shared/http/dashboardFetchInterceptor';

installDashboardFetchInterceptor();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
