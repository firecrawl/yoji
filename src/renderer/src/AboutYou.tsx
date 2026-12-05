// First run's About you step, right after this device signs in: the owner's name and email, saved on the deployment
// (ownerDetails.ts) so account.me, the switcher and Settings › Profile have them on every device. Every yoji account
// signs in with a code, so nothing else ever asks for an email, and an email can't clash with anything: saving one
// only labels this account. It's recommended, and Not now leaves both as they are.
//
// It names the account this computer is on, with Use a different account, so someone who landed in the wrong one (a
// server this computer set up for itself, say) gets out without finishing. An email that already labels another
// account on this computer offers to switch to that account instead. A save that fails says why in plain words
// (shared/plainError.ts), and Not now still carries on.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { api } from '../../../convex/_generated/api';
import { deploymentName, emailAddress } from '../../shared/accounts';
import { NAME_MAX } from '../../shared/profile';
import { plainError } from '../../shared/plainError';
import { useT } from '../../shared/i18n/react';
import { setConfig, useConfig } from './config';
import { Foot, Head, Status } from './FirstRun';
import { useLive } from './layers/SettingsDevices';
import { emailProblem, saveOwner } from './ownerDetails';
import { bridge } from './platform';

export function AboutYou({ onNext, onOther }: { onNext: () => void; onOther: () => void }): ReactElement {
  const cfg = useConfig();
  const me = useLive(api.account.me, {}).data;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);
  const t = useT();
  useEffect(() => {
    if (!me || edited.current) return;
    setName(me.name);
    setEmail(me.email ?? '');
  }, [me]);
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    edited.current = true;
    set(e.target.value);
    setError(null);
  };
  const typed = emailAddress(email);
  const accounts = cfg?.accounts;
  const elsewhere = typed ? accounts?.list.find((a) => a.id !== accounts.active && a.email === typed) : undefined;
  const switchTo = async (id: string) => {
    setConfig(await bridge.saveConfig({ welcome: 'checklist' }));
    await bridge.switchAccount(id);
  };
  const submit = async () => {
    if (busy) return;
    const why = emailProblem(email, true);
    if (why) return setError(why);
    if (!name.trim() && !email.trim()) return onNext();
    setBusy(true);
    try {
      await saveOwner({ name, email });
      onNext();
    } catch (e) {
      setError(plainError(e));
      setBusy(false);
    }
  };
  const server = cfg?.convexUrl ? deploymentName(cfg.convexUrl) : '';
  return (
    <form
      className="fr-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Head eyebrow={t('shell.fr.you')} title={t('shell.fr.you.title')} lead={t('shell.fr.you.lead')} />
      <div className="fr-fields">
        <label className="fr-field">
          <span>{t('settings.profile.name')}</span>
          <input className="set-in" autoFocus value={name} maxLength={NAME_MAX} autoComplete="name" placeholder={t('settings.profile.yourName')} onChange={edit(setName)} />
        </label>
        <label className="fr-field">
          <span>
            {t('settings.profile.email')}
            <em>{t('shell.fr.you.recommended')}</em>
          </span>
          <input className={`set-in ${error ? 'bad' : ''}`} type="email" value={email} spellCheck={false} autoComplete="email" aria-invalid={!!error} placeholder={t('settings.profile.emailPlaceholder')} onChange={edit(setEmail)} />
        </label>
        {elsewhere ? (
          <div className="fr-elsewhere" role="status">
            <span>{t('shell.fr.you.elsewhere', { email: typed ?? '', server: deploymentName(elsewhere.url) })}</span>
            <button type="button" className="btn" onClick={() => void switchTo(elsewhere.id)}>
              {t('shell.fr.you.switch')}
            </button>
          </div>
        ) : null}
        {error ? <Status kind="bad">{error}</Status> : null}
      </div>
      <Foot>
        <button className="btn pri" type="submit" disabled={busy}>
          {t('shell.continue')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onNext}>
          {t('shell.fr.notNow')}
        </button>
      </Foot>
      <p className="fr-on">
        <span>{t('shell.fr.on', { server })}</span>
        <button type="button" className="fr-inline" onClick={onOther}>
          {t('shell.fr.other')}
        </button>
      </p>
    </form>
  );
}
