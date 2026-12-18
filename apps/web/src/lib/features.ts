/**
 * API testing is switched off for now so the product can focus on browser (UI) testing.
 * Nothing is removed: set NEXT_PUBLIC_API_TESTING=true when the web app is built to show it again.
 */
export const API_TESTING_ENABLED = process.env.NEXT_PUBLIC_API_TESTING === 'true';
