import { useEffect, useState } from 'react';
import AndroidPhoneApp from './components/AndroidPhoneApp';
import { sendPhoneAction, type PhoneState } from './phoneState';
import { applyDocumentLang } from './i18n';

export default function PhoneApp() {
  const [state, setState] = useState<PhoneState | null>(null);
  const [message, setMessage] = useState<{ text: string } | null>(null);
  useEffect(() => {
    window.glintPhoneUpdate = (json) => setState(JSON.parse(json));
    window.glintPhoneMessage = (text) => setMessage({ text });
    sendPhoneAction({ type: 'ready' });
    return () => {
      delete window.glintPhoneUpdate;
      delete window.glintPhoneMessage;
    };
  }, []);

  const lang = state?.lang;
  useEffect(() => {
    if (lang) applyDocumentLang(lang);
  }, [lang]);

  const theme = state?.theme;
  useEffect(() => {
    if (!theme) return;
    document.documentElement.style.colorScheme = theme;
    document.documentElement.style.backgroundColor = theme === 'dark' ? '#0C0C0B' : '#FCFCFA';
  }, [theme]);

  if (!state) return null;
  return <AndroidPhoneApp state={state} onAction={sendPhoneAction} message={message} fill />;
}
