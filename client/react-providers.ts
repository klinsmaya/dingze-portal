import {
  defineClientReactProviders,
  type AppClientReactProviderDefinition,
} from '@nocobase/app-client/plugins';
import { createElement } from 'react';
import { Toaster as SonnerToaster } from 'sonner';

import { AccountGate } from '#components/dingze/account-gate';
import { ConfirmProvider } from '#components/dingze/confirm';
import { Toaster } from '#components/ui/toast';

import { AppThemeProvider } from './theme/theme-provider.js';

function SonnerHost() {
  return createElement(SonnerToaster, {
    position: 'top-center',
    richColors: true,
    closeButton: true,
  });
}

export const reactProviders: readonly AppClientReactProviderDefinition[] =
  defineClientReactProviders([
    {
      component: AppThemeProvider,
      layer: 'root',
      name: 'theme',
    },
    {
      component: AccountGate,
      layer: 'application',
      name: 'dingze-account-gate',
    },
    {
      component: ConfirmProvider,
      layer: 'application',
      name: 'dingze-confirm',
    },
    {
      component: Toaster,
      layer: 'application',
      name: 'toaster',
    },
    {
      component: SonnerHost,
      layer: 'application',
      name: 'sonner-toaster',
    },
  ]);

export default reactProviders;
