import ConversationSharingProvider from './conversation-sharing.js';
import DingzeAgentsProvider from './dingze-agents.js';
import DingzeAuthorizationProvider from './dingze-authz.js';
import DingzeServicesProvider from './dingze-services.js';
import LifecycleProvider from './lifecycles.js';
import SubmissionProvider from './submission.js';
import type { ApplicationServiceProviderConstructor } from '@nocobase/app-server/application';

const serviceProviders: readonly ApplicationServiceProviderConstructor[] = [
  SubmissionProvider,
  ConversationSharingProvider,
  DingzeAuthorizationProvider,
  LifecycleProvider,
  DingzeServicesProvider,
  DingzeAgentsProvider,
];

export default serviceProviders;
