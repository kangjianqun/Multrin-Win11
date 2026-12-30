import styled from 'styled-components';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';

export const AttachmentErrorButton = styled.button`
  -webkit-app-region: no-drag;
  flex-shrink: 0;
`;


export const StyledToolbar = styled.div`
  -webkit-app-region: no-drag;
  position: relative;
  z-index: 100;
  display: flex;
  flex-flow: row;
  color: ${(props: any) => props.theme.foreground};
  width: 100%;
  height: ${TOOLBAR_HEIGHT}px;

  padding-left: 0;
`;

export const WindowDragHandle = styled.div`
  -webkit-app-region: no-drag;
  flex: 0 0 56px;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
  cursor: move;
  color: ${(props: any) => props.theme.foreground};
  opacity: 0.75;
  svg { pointer-events: none; }
`;
