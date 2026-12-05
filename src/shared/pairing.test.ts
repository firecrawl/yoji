import { describe, expect, it, vi } from 'vitest';
import { deploymentName, deploymentUrl } from './accounts';
import { refusedSignIn, startPairing, typedServer } from './pairing';

describe('refusedSignIn', () => {
  it('matches the text convex/lib.ts SIGN_IN throws', () => {
    expect(refusedSignIn('Sign in to yoji. This needs your yoji account.')).toBe(true);
  });
  it('ignores other errors and nothing', () => {
    expect(refusedSignIn('Can’t reach your yoji server')).toBe(false);
    expect(refusedSignIn('Please sign in to yoji')).toBe(false);
    expect(refusedSignIn(null)).toBe(false);
    expect(refusedSignIn('')).toBe(false);
  });
});

describe('typedServer', () => {
  it('turns what the pairing panel shows into the deployment URL', () => {
    expect(deploymentUrl(typedServer(' happy-otter-123 '))).toBe('https://happy-otter-123.convex.cloud');
    expect(deploymentUrl(typedServer('convex.example.com'))).toBe('https://convex.example.com');
    expect(deploymentUrl(typedServer('https://happy-otter-123.convex.cloud/'))).toBe('https://happy-otter-123.convex.cloud');
    expect(deploymentUrl(typedServer('http://127.0.0.1:3210'))).toBe('http://127.0.0.1:3210');
  });
  it('finds a deployment outside the default region from the name and region the panel shows', () => {
    expect(deploymentUrl(typedServer('quiet-heron-512.eu-west-1'))).toBe('https://quiet-heron-512.eu-west-1.convex.cloud');
    expect(deploymentUrl(typedServer(deploymentName('https://quiet-heron-512.ca-central-1.convex.cloud')))).toBe('https://quiet-heron-512.ca-central-1.convex.cloud');
  });
});

describe('startPairing', () => {
  const code = { code: 'K7QM-4XRP', expiresAt: 1 };

  it('sends the refresh token as proof, once', async () => {
    const start = vi.fn(async () => code);
    expect(await startPairing(start, 'rt|s')).toEqual(code);
    expect(start.mock.calls).toEqual([[{ refreshToken: 'rt|s' }]]);
  });

  it('asks a deployment from before the proof again without it', async () => {
    const start = vi.fn(async (args: { refreshToken?: string }) => {
      if (args.refreshToken) throw new Error('[Request ID: 1] Server Error\nArgumentValidationError: Object contains extra field `refreshToken` that is not in the validator.');
      return code;
    });
    expect(await startPairing(start, 'rt|s')).toEqual(code);
    expect(start.mock.calls).toEqual([[{ refreshToken: 'rt|s' }], [{}]]);
  });

  it('passes on every other refusal without asking again', async () => {
    const refused = Object.assign(new Error('Uncaught ConvexError'), { data: 'Update yoji on this device to pair a new device.' });
    const start = vi.fn(async () => {
      throw refused;
    });
    await expect(startPairing(start, 'rt|s')).rejects.toBe(refused);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
