// Which yoji backend a deployment runs, so a new app never calls a function an older server doesn't have.

/**
 * The backend version this app carries (convex/, pushed by setup), which account:status reports for the deployment.
 * Bump it when the app starts calling a public function that older backends lack: first run then updates the server
 * with its deploy key, or stops and says so, instead of calling what isn't there.
 */
export const BACKEND_VERSION = 1;

/**
 * The newest public function first run calls, for a deployment from before account:status had a version: one that
 * lacks it is older than this app.
 */
export const NEWEST_FIRST_RUN_CALL = 'account:setDetails';
