import * as React from 'react';
import styled from 'styled-components';
import { closeWindow, minimizeWindow, maximizeWindow } from '~/renderer/views/app/utils/windows';
const Root = styled.div`
  -webkit-app-region: no-drag;
  display: flex;
  height: 100%;
  flex-shrink: 0;
  button { width: 46px; height: 100%; background: transparent; border: 0;
    color: inherit; display: flex; align-items: center; justify-content: center; }
  button:hover { background: rgba(127, 127, 127, 0.22); }
  @media (max-width: 360px) { button { width: 24px; } }
  button:last-child:hover { background: #c42b1c; color: white; }
`;
export function WindowControls() {
  return <Root onPointerDown={event => event.stopPropagation()}>
    <button type="button" title="最小化" aria-label="最小化" onClick={minimizeWindow}>
      <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5.5h10" stroke="currentColor" /></svg>
    </button>
    <button type="button" title="最大化或还原" aria-label="最大化或还原" onClick={maximizeWindow}>
      <svg width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" /></svg>
    </button>
    <button type="button" title="释放窗口并退出" aria-label="释放窗口并退出" onClick={closeWindow}>
      <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
    </button>
  </Root>;
}
