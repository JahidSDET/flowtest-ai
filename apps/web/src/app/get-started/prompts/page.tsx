import { redirect } from 'next/navigation';

/** Prompt templates used to be a tab of Get started; old links and bookmarks still arrive here. */
export default function OldPromptTemplatesAddress() {
  redirect('/prompts');
}
