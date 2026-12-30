import { observer } from 'mobx-react-lite';
import * as React from 'react';

import store from '~/renderer/views/app/store';
import { StyledToolbar, WindowDragHandle, AttachmentErrorButton } from './style';
import { Tabbar } from '../Tabbar';
import { ToolbarButton } from '../ToolbarButton';
import { icons } from '../../constants';
import { ipcRenderer } from '~/renderer/desktop';
import { WindowControls } from '~/renderer/components/WindowControls';

const onMenuClick = () => {
  ipcRenderer.send(`menu-toggle-${store.windowId}`);
};

export const Toolbar = observer(() => {
  return (
    <StyledToolbar>
      <Tabbar />
      {store.attachmentError && (
        <AttachmentErrorButton type="button"
          title={store.attachmentError}
          onClick={() => { window.alert(store.attachmentError); store.attachmentError = ''; }}>
          操作失败 · 查看
        </AttachmentErrorButton>
      )}
      <WindowDragHandle title="拖动此处移动 Multrin 窗口" aria-label="移动主窗口">
        <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="5" cy="4" r="1.5" /><circle cx="11" cy="4" r="1.5" />
          <circle cx="5" cy="9" r="1.5" /><circle cx="11" cy="9" r="1.5" />
          <circle cx="5" cy="14" r="1.5" /><circle cx="11" cy="14" r="1.5" />
        </svg>
      </WindowDragHandle>
      <ToolbarButton
        title="更多选项"
        icon={icons.more}
        size={18}
        style={{ marginRight: 16 }}
        onClick={onMenuClick}
      />
      <WindowControls />
    </StyledToolbar>
  );
});
