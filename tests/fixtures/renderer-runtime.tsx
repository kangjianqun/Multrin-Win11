import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { autorun, configure } from 'mobx';
import { ServerStyleSheet } from 'styled-components';
import store from '../../src/renderer/views/app/store';
import menuStore from '../../src/renderer/views/menu/store';
import { App as MainApp } from '../../src/renderer/views/app/components/App';
import { App as MenuApp } from '../../src/renderer/views/menu/components/App';
import { bootstrap,ipcRenderer } from '../../src/renderer/desktop';

configure({ enforceActions: 'never' });
export async function verify() {
  await bootstrap;
  await Promise.resolve();
  assert.equal(store.windowId, 1);
  assert.equal(menuStore.id, 1);
  const tabs = store.tabsStore;
  const send=ipcRenderer.send,sent:string[]=[];
  ipcRenderer.send=channel=>{sent.push(channel);};
  const restored=tabs.addTab(100,'Restored',undefined,true);
  assert.equal(tabs.selectedTabId,100);assert.equal(sent.length,0);
  restored.select();assert.deepEqual(sent,['select-window']);
  tabs.tabs=[];ipcRenderer.send=send;
  console.log('PASS actual tab creation applies host selection silently while user selection still notifies the host');
  const first = tabs.addTab(101, 'Alpha', undefined, false);
  const second = tabs.addTab(102, 'Beta', undefined, false);
  const selected: number[] = [];
  const dispose = autorun(() => { selected.push(tabs.selectedTabId); });
  tabs.selectTabByNumber(2);
  assert.equal(tabs.selectedTabId, second.id);
  second.isHidden = true;
  tabs.selectTabByNumber(1);
  assert.equal(tabs.selectedTabId, first.id);
  assert(selected.includes(second.id) && selected.includes(first.id));
  const old = first.favicon;
  first.setIcon(new Uint8Array([1, 2, 3]));
  assert(first.favicon.startsWith('blob:'));
  first.setIcon(new Uint8Array());
  assert.equal(first.favicon, old);
  console.log('PASS actual MobX 6 stores initialize, react to numeric selection and skip hidden tabs');

  for (const dark of [false, true]) {
    store.settings.dark = dark; menuStore.settings.dark = dark;
    first.setIcon(new Uint8Array([137, 80, 78, 71]));
    const sheet = new ServerStyleSheet();
    try {
      const main = renderToString(sheet.collectStyles(<MainApp />));
      const menu = renderToString(sheet.collectStyles(<MenuApp />));
      const css = sheet.getStyleTags();
      assert(main.includes('最小化') && main.includes('最大化或还原'));
      assert(main.includes('Alpha') && main.includes('data-tab-id="101"'));
      assert(main.includes('data-tab-icon="true"') && main.includes('更多选项'));
      assert(menu.includes('老板键设置') && menu.includes('允许拖入窗口'));
      assert(!/\$(visible|color)|background-\$color/.test(css));
      assert(!/ (isClosing|selected|hovered|activated|autoInvert)=/.test(main + menu));
      assert(css.includes('-webkit-app-region:no-drag'));
    } finally { sheet.seal(); }
  }
  first.setIcon(new Uint8Array());
  dispose();
  console.log('PASS actual React 19 and styled-components 6 render both themes without leaking style props');
}
