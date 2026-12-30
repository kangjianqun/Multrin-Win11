import styled from 'styled-components';

export const StyledTabbar = styled.div`
  min-width: 0;
  height: 100%;
  width: 100%;
  flex: 1 1 0;
  position: relative;
  overflow: hidden;
  transition: 0.3s opacity, 0.3s transform;
  margin-right: 32px;
  @media (max-width: 360px) { margin-right: 8px; }
  display: flex;
`;

export const TabsContainer = styled.div`
  height: 100%;
  width: 100%;
  -webkit-app-region: no-drag;
  position: relative;
  overflow: hidden;
  white-space: nowrap;
  display: flex;
  align-items: center;
`;
