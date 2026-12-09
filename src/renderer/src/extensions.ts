// The Mac's extensions (see shared/extensions), plus the agent's logo, which the Vite glob finds only when this checkout
// has extensions/assets. Without it, the agent draws its neutral glyph.
export { extensions } from '../../shared/extensions';

/** The agent’s own logo from extensions/assets when this checkout has it. Without it, the agent draws the neutral agent glyph. */
export const agentLogo: string | undefined = Object.values(import.meta.glob<string>('../../../extensions/assets/agent.png', { eager: true, import: 'default' }))[0];
