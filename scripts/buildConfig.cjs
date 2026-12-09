// The Mac app id, Developer ID signing identity and release team.
//
// Official releases (YOJI_RELEASE=1, set only by .github/workflows/release.yml and scripts/release-mac.sh) always ship as
// RELEASE_APP_ID, signed by the team in YOJI_TEAM_ID. Every other build takes its app id and identity from the first of:
// 1. YOJI_APP_ID and YOJI_SIGN_IDENTITY in the environment;
// 2. extensions/build.json, this checkout's own build settings, when it has them;
// 3. the public defaults: dev.yoji.app, and no identity, so sign.cjs uses "yoji Local Signing" or an ad-hoc signature.
// No build but a release may use RELEASE_APP_ID: macOS installs an update only when its bundle id and team match the
// running app, so a local build under that id could pass as an official update if the release team ever signed it.
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const RELEASE_APP_ID = 'com.firecrawl.yoji';

/** The build settings for this environment and extensions/build.json (`ownBuild`). */
function buildConfig(env, ownBuild) {
  const release = env.YOJI_RELEASE === '1';
  if (release && env.YOJI_APP_ID && env.YOJI_APP_ID !== RELEASE_APP_ID) {
    throw new Error(`Releases ship as ${RELEASE_APP_ID}; unset YOJI_APP_ID (${env.YOJI_APP_ID}).`);
  }
  const appId = release ? RELEASE_APP_ID : env.YOJI_APP_ID || ownBuild.appId || 'dev.yoji.app';
  if (!release && appId === RELEASE_APP_ID) {
    throw new Error(`${RELEASE_APP_ID} is the id of official releases, which only the release workflow builds. Use another YOJI_APP_ID.`);
  }
  return {
    release,
    appId,
    signIdentity: env.YOJI_SIGN_IDENTITY || (release ? '' : ownBuild.signIdentity || ''),
    teamId: release ? env.YOJI_TEAM_ID || '' : '',
  };
}

const file = join(__dirname, '..', 'extensions', 'build.json');
const ownBuild = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

module.exports = { ...buildConfig(process.env, ownBuild), RELEASE_APP_ID, buildConfig, ownBuild };
