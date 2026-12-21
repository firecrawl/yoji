import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ConfigState, ConnectStep, MediaEvent, NavEvent, PairingStart, YojiBridge, YojiConfig } from '../shared/bridge';
import type { SetupStep } from '../shared/deploySetup';
import { applySwitchSeed, type SwitchSeed } from '../shared/devicePrefs';

const listen = <T>(channel: string, cb: (v: T) => void) => {
  const fn = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, fn);
  return () => {
    ipcRenderer.removeListener(channel, fn);
  };
};

const bridge: YojiBridge = {
  isMac: process.platform === 'darwin',
  os: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux',
  wayland: process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY),
  getConfig: () => ipcRenderer.invoke('config:get') as Promise<ConfigState>,
  saveConfig: (patch: Partial<YojiConfig>) => ipcRenderer.invoke('config:set', patch) as Promise<ConfigState>,
  onConfig: (cb) => listen('config:changed', cb),
  onNav: (cb) => listen<NavEvent>('nav', cb),
  openMain: (nav) => ipcRenderer.send('win:open-main', nav ?? null),
  openQuickAdd: () => ipcRenderer.send('quick:open'),
  hideWindow: () => ipcRenderer.send('win:hide'),
  onHidden: (cb) => listen('win:hidden', cb),
  resizeWindow: (height) => ipcRenderer.send('win:resize', height),
  fitFlight: (room) => ipcRenderer.send('win:flight', room),
  flushStorage: () => ipcRenderer.send('storage:flush'),
  splitMenu: (state) => ipcRenderer.send('menu:split', state),
  shareUndo: (entries) => ipcRenderer.send('undo:share', entries),
  tasksScope: (scope) => ipcRenderer.send('tray:scope', scope),
  onMedia: (cb) => listen<MediaEvent>('media', cb),
  onWake: (cb) => listen('power:wake', cb),
  revealFile: (path) => ipcRenderer.send('media:reveal', path),
  copyMedia: (url, kind, x, y) => ipcRenderer.send('media:copy', { url, kind, x, y }),
  downloadMedia: (url, kind) => ipcRenderer.send('media:download', { url, kind }),
  putFile: async (url, type, data, id, onProgress) => {
    const off = id && onProgress ? listen<{ id: string; sent: number; total: number }>('upload:progress', (p) => p.id === id && onProgress(p.sent, p.total)) : undefined;
    try {
      return (await ipcRenderer.invoke('upload:put', { url, type, data, id })) as { ok: boolean; status: number };
    } finally {
      off?.();
    }
  },
  cancelPut: (id) => ipcRenderer.send('upload:cancel', id),
  authToken: (force) => ipcRenderer.invoke('auth:token', force) as Promise<string | null>,
  signIn: (input) => ipcRenderer.invoke('auth:signIn', input) as ReturnType<YojiBridge['signIn']>,
  finishSignIn: () => ipcRenderer.invoke('auth:finish') as Promise<string | null>,
  cancelSignIn: () => ipcRenderer.invoke('auth:cancel') as Promise<void>,
  checkServer: (url) => ipcRenderer.invoke('auth:checkServer', url) as ReturnType<YojiBridge['checkServer']>,
  setUpDeployment: (input) => ipcRenderer.invoke('setup:deploy', input) as Promise<string | null>,
  deploymentForKey: (key) => ipcRenderer.invoke('setup:keyDeployment', key) as ReturnType<YojiBridge['deploymentForKey']>,
  signInAsOwner: (input) => ipcRenderer.invoke('setup:owner', input) as Promise<string | null>,
  onSetupStep: (cb) => listen<SetupStep>('setup:step', cb),
  connectConvex: () => ipcRenderer.invoke('connect:start') as ReturnType<YojiBridge['connectConvex']>,
  onConnectStep: (cb) => listen<ConnectStep>('connect:step', cb),
  answerConnect: (answer) => ipcRenderer.invoke('connect:answer', answer) as Promise<void>,
  cancelConnect: () => ipcRenderer.invoke('connect:cancel') as Promise<void>,
  signOut: () => ipcRenderer.invoke('auth:signOut') as Promise<void>,
  startPairing: () => ipcRenderer.invoke('pairing:start') as Promise<PairingStart>,
  switchAccount: (id) => ipcRenderer.invoke('accounts:switch', id) as Promise<void>,
  addAccount: (input) => ipcRenderer.invoke('accounts:add', input) as ReturnType<YojiBridge['addAccount']>,
  signOutAccount: (id) => ipcRenderer.invoke('accounts:signOut', id) as Promise<void>,
  openFile: (name, from) => ipcRenderer.invoke('file:open', typeof from === 'string' ? { name, url: from } : { name, data: from }) as Promise<string | null>,
  readMarkdownFile: (path) => ipcRenderer.invoke('mdfile:read', path) as ReturnType<YojiBridge['readMarkdownFile']>,
  writeMarkdownFile: (path, text, base) => ipcRenderer.invoke('mdfile:write', { path, text, base }) as ReturnType<YojiBridge['writeMarkdownFile']>,
  watchMarkdownFile: (path, cb) => {
    const off = listen<{ path: string; text: string | null; mtime: number }>('mdfile:changed', (file) => file.path === path && cb({ text: file.text, mtime: file.mtime }));
    ipcRenderer.send('mdfile:watch', path);
    return () => { off(); ipcRenderer.send('mdfile:unwatch', path); };
  },
  revealMarkdownFile: (path) => ipcRenderer.send('mdfile:reveal', path),
  restartToUpdate: () => ipcRenderer.send('app:restart'),
  readPdf: (url) => ipcRenderer.invoke('file:pdf', url) as Promise<ArrayBuffer | null>,
  downloadFile: (name, from) => ipcRenderer.invoke('file:download', typeof from === 'string' ? { name, url: from } : { name, data: from }) as Promise<{ path: string; name: string } | { error: string }>,
  valueTargets: () => ipcRenderer.invoke('values:targets') as ReturnType<NonNullable<YojiBridge['valueTargets']>>,
  configureValueStore: (fields) => ipcRenderer.invoke('values:configure', fields) as ReturnType<NonNullable<YojiBridge['configureValueStore']>>,
  signInValueStore: () => ipcRenderer.invoke('values:signIn') as Promise<string | null>,
  saveValue: (input) => ipcRenderer.invoke('values:save', input) as ReturnType<NonNullable<YojiBridge['saveValue']>>,
};

// A switch to another account carries the Mac's own display prefs into that account's storage before the page reads it,
// once per switch, so a window opened later keeps what was changed since.
try {
  applySwitchSeed(ipcRenderer.sendSync('accounts:seed') as SwitchSeed, localStorage);
} catch {}

contextBridge.exposeInMainWorld('yoji', bridge);
