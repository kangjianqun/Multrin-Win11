import { observer } from 'mobx-react-lite';
import * as React from 'react';

import store from '~/renderer/views/app/store';
import { StyledToolbar, WindowDragHandle, AttachmentErrorButton } from './style';
import { Tabbar } from '../Tabbar';
import { ToolbarButton } from '../ToolbarButton';
import { icons } from '../../constants';
import { desktop, ipcRenderer } from '~/renderer/desktop';
import { WindowControls } from '~/renderer/components/WindowControls';

const onMenuClick = () => {
  ipcRenderer.send(`menu-toggle-${store.windowId}`);
};

export const Toolbar = observer(() => {
  const dragRef=React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{
    const element=dragRef.current;if(!element)return undefined;
    let previous='';
    const update=()=>{
      const r=element.getBoundingClientRect(),scale=window.devicePixelRatio;
      if(r.width<=0||r.height<=0)return;
      const region={right:Math.max(0,Math.round((window.innerWidth-r.right)*scale)),
        top:Math.max(0,Math.round(r.top*scale)),width:Math.round(r.width*scale),height:Math.round(r.height*scale)};
      const key=JSON.stringify(region);if(key===previous)return;previous=key;
      desktop.request({action:'set-drag-region',region})
        .catch(error=>{store.attachmentError=error.message;});
    };
    const observer=new ResizeObserver(update);observer.observe(element);if(element.parentElement)observer.observe(element.parentElement);
    window.addEventListener('resize',update);
    update();return()=>{observer.disconnect();window.removeEventListener('resize',update);};
  });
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
      <WindowDragHandle ref={dragRef} title="拖动此处移动 Multrin 窗口" aria-label="移动主窗口">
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
