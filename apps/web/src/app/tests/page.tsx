import { redirect } from 'next/navigation';

/** The test library now lives inside each project. */
export default function Page() {
  redirect('/projects');
}
