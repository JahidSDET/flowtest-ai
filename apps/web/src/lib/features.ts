/**
 * API testing is on by default. Set NEXT_PUBLIC_API_TESTING=false when the web app is built to hide it
 * (for an install that only wants browser tests).
 */
export const API_TESTING_ENABLED = process.env.NEXT_PUBLIC_API_TESTING !== 'false';
