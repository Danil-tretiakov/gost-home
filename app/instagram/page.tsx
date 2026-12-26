import { redirect } from 'next/navigation';
import { signInPath } from '../../lib/auth-mode';
import { getAccess } from '../permissions';
import InstagramSetup from './setup';

export const dynamic = 'force-dynamic';

/** Where the key of the company's Instagram account is put in. Owner and administrators only, the API checks again. */
export default async function InstagramPage() {
  const access = await getAccess();
  if (!access.caps.admin) redirect(access.email ? '/' : signInPath());
  return <InstagramSetup />;
}
