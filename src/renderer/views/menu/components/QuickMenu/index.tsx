import * as React from 'react';
import { observer } from 'mobx-react-lite';

import { MenuItem, MenuItems, Content, Icon, MenuItemTitle } from './style';
import { icons } from '~/renderer/views/app/constants/icons';
import { ipcRenderer } from '~/renderer/desktop';
import store from '../../store';
import { Switch } from '~/renderer/components/Switch';

const onChangeIconClick = () => {
  ipcRenderer.send(`change-icon-${store.id}`);
};

const onDarkClick = () => {
  store.settings.dark = !store.settings.dark;
  store.saveSettings();
};

const onAttachClick = () => {
  ipcRenderer.send(`toggle-attaching-${store.id}`, !store.attachingEnabled);
};

export const QuickMenu = observer(({ onChangeTitleClick, onBossKeyClick }: { onChangeTitleClick: () => void; onBossKeyClick: () => void }) => {
  return (
    <div
      style={{
        display: 'flex',
        flexFlow: 'column',
      }}
    >
      <Content>
        <MenuItems>
          <MenuItem onClick={() => ipcRenderer.send('hide-to-tray')}>
            <Icon $icon={icons.more} />
            <MenuItemTitle>隐藏到托盘</MenuItemTitle>
          </MenuItem>
          <MenuItem onClick={onChangeTitleClick}>
            <Icon as="span" aria-hidden="true" style={{ backgroundImage: 'none', filter: 'none', textAlign: 'center', lineHeight: '20px' }}>T</Icon>
            <MenuItemTitle>修改窗口标题</MenuItemTitle>
          </MenuItem>
          <MenuItem onClick={onChangeIconClick}>
            <Icon $icon={icons.photo}></Icon>
            <MenuItemTitle>Change window icon</MenuItemTitle>
          </MenuItem>
          <MenuItem onClick={onBossKeyClick}>
            <Icon as="span" style={{ backgroundImage: 'none', filter: 'none', textAlign: 'center' }}>⌨</Icon>
            <MenuItemTitle>老板键设置</MenuItemTitle>
          </MenuItem>
          <MenuItem onClick={onDarkClick}>
            <Icon $icon={icons.theme}></Icon>
            <MenuItemTitle>Dark theme</MenuItemTitle>
            <Switch value={store.settings.dark} />
          </MenuItem>
          <MenuItem onClick={() => ipcRenderer.send(`show-hidden-tabs-${store.id}`)}>
            <Icon $icon={icons.more} />
            <MenuItemTitle>隐藏的标签</MenuItemTitle>
          </MenuItem>
          <MenuItem onClick={onAttachClick}>
            <Icon $icon={icons.dropWindow}></Icon>
            <MenuItemTitle>允许拖入窗口</MenuItemTitle>
            <Switch value={store.attachingEnabled} />
          </MenuItem>
          <MenuItem style={{ height: 52 }} title="只影响之后拖入的窗口。异常退出恢复尚未通过，主程序崩溃可能导致软件窗口被销毁；只用于测试。" onClick={() =>
            ipcRenderer.send('set-child-embedding', !store.settings.childEmbedding)}>
            <Icon as="span" aria-hidden="true" style={{ backgroundImage: 'none', filter: 'none', textAlign: 'center' }}>▣</Icon>
            <MenuItemTitle>
              <div>真实子窗口嵌入（实验）</div>
              <div style={{ fontSize: 10, opacity: 0.8, marginTop: 3 }}>仅供测试，异常退出可能丢失窗口</div>
            </MenuItemTitle>
            <Switch value={store.settings.childEmbedding} />
          </MenuItem>
        </MenuItems>
      </Content>
    </div>
  );
});
