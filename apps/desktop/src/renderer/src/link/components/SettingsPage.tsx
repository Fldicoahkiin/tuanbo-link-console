import type { ReactNode } from 'react';
import { settingsSection, type SettingsCategory, type SettingsScope } from './settings-navigation';
import './settings-page.css';

const scopeText: Record<SettingsScope, string> = { machine: '本机设置', project: '工程设置', help: '帮助' };
const widePages = new Set<SettingsCategory>(['ma2', 'virtual', 'obs', 'maintenance', 'logs', 'shortcuts']);
const scopeHelp: Record<SettingsScope, string> = {
  machine: '保存在这台电脑上，打开哪个工程都一样',
  project: '保存在工程文件里，换电脑打开这个工程也一样；改完记得保存工程',
  help: '查看记录、联系售后'
};

/** Where a group of settings is saved, next to its title, so this computer's and the project's settings are never confused. */
export function ScopeTag({ scope }: { scope: SettingsScope }): JSX.Element {
  return <span className="settings-scope-tag" data-scope={scope} title={scopeHelp[scope]}>{scopeText[scope]}</span>;
}

/**
 * The sidebar names the page. Its scope and description share one line above the form.
 * `notices` are page-wide states such as "locked while
 * playing". The content is a stack of cards (link/ui Card).
 */
export function SettingsPage({ id, hidden, notices, actions, children }: {
  id: SettingsCategory;
  hidden: boolean;
  notices?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const { name: title, detail, scope } = settingsSection(id);
  return <section hidden={hidden} data-settings-section={id} className={widePages.has(id) ? 'settings-page' : 'settings-page settings-form'} data-density="comfortable" aria-label={`${title}设置`}>
    <header className="settings-page-heading">
      <ScopeTag scope={scope} />
      <p>{detail}</p>
      {actions && <div className="settings-page-actions">{actions}</div>}
    </header>
    {notices ? <div className="settings-page-notices">{notices}</div> : null}
    <div className="settings-page-body">{children}</div>
  </section>;
}
