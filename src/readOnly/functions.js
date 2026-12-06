// firebase/functions, with every server action checked against the read-only
// switch - except the few that only fetch something to look at.
export * from '@firebase/functions';
import * as F from '@firebase/functions';
import { assertWritable } from './state';

// confirmEmailForTwoStep: setting up your own two-step sign-in, which an
// investor does too. getChatAttachmentUrl: opening a file in your own chat.
const READS = new Set(['getReceiptUrls', 'getExpenseReportUrl', 'getExecutiveNotesFile', 'getPermitDocUrl', 'getWorkOrderFileUrl', 'describeAccountSetup', 'guideDriveSearch', 'getChatAttachmentUrl', 'confirmEmailForTwoStep']);

export const httpsCallable = (functions, name, options) => {
  const call = F.httpsCallable(functions, name, options);
  if (READS.has(name)) return call;
  return (...a) => { assertWritable(); return call(...a); };
};
