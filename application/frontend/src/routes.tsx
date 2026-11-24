import { createBrowserRouter } from 'react-router-dom';
import Recovery from './pages/system/recovery';
import { MainSystemOnly } from './components/main-system-only';
import Dashboard from './pages/dashboard';
import ErrorPage from './pages/error';
import Terminal from './pages/system/terminal';
import 'xterm/css/xterm.css';
import Update from './pages/system/update';
import License from './pages/license';
import Storage from './pages/storage';
import Vm from './pages/vm';
import ShowVm from './pages/vm/show/vm';
import XmlVm from './pages/vm/xml/vm';
import { Networks } from './pages/network';
import { Users } from './pages/system/users';
import { Password } from './pages/system/users/password';
import EditNetwork from './pages/network/edit/network';
import Features from './pages/system/features';
import SystemOverview from './pages/system/overview';
export function getRouter() {
  return createBrowserRouter([
    { path: '/', element: <Dashboard />, errorElement: <ErrorPage /> },
    { path: '/license', element: <License /> },
    { path: '/storage', element: <Storage /> },
    { path: '/system', element: <SystemOverview /> },
    { path: '/system/terminal', element: <Terminal /> },
    { path: '/system/recovery', element: <Recovery /> },
    {
      path: '/system/update',
      element: (
        <MainSystemOnly>
          <Update />
        </MainSystemOnly>
      ),
    },
    {
      path: '/system/features',
      element: (
        <MainSystemOnly>
          <Features />
        </MainSystemOnly>
      ),
    },
    { path: '/system/users', element: <Users /> },
    { path: '/vm', element: <Vm /> },
    { path: '/vm/show/:id', element: <ShowVm /> },
    { path: '/vm/xml/:id', element: <XmlVm /> },
    { path: '/vm/create', element: <ShowVm /> },
    { path: '/network', element: <Networks /> },
    { path: '/network/edit/:id', element: <EditNetwork /> },
    { path: '/system/users/:id', element: <Users /> },
    { path: '/system/users/:id/password', element: <Password /> },
  ]);
}
