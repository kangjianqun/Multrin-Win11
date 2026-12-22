import styled from 'styled-components';

export const StyledApp = styled.div`
  border: 1px solid rgba(0, 0, 0, 0.12);
  overflow: hidden;
  position: relative;
  background-color: ${(props: any) => (props.theme.dark ? '#2b2b2b' : 'white')};
  color: ${(props: any) => (props.theme.dark ? '#fff' : '#000')};
  height: 100vh;
  padding: 8px;
`;

export const Title = styled.div`
  font-size: 16px;
`;

export const Subtitle = styled.div`
  font-size: 13px;
  opacity: 0.54;
  margin-top: 8px;
`;

export const Buttons = styled.div`
  display: flex;
  margin-top: 16px;
  float: right;
`;

export const TitleEditor = styled.form`
  display: flex;
  flex-direction: column;
  padding: 8px;
  > label { margin-bottom: 10px; }
  font-size: 13px;
`;

export const TitleInput = styled.input`
  width: 100%;
  height: 36px;
  border: 1px solid #888;
  border-radius: 4px;
  padding: 0 8px;
  color: inherit;
  background: ${(props: any) => props.theme.dark ? '#383838' : '#fff'};
  user-select: text;
`;

export const TitleActions = styled.div`
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
  > button + button { margin-left: 8px; }
`;

export const ActionButton = styled.button`
  min-width: 56px;
  padding: 5px 10px;
  border: 1px solid #888;
  border-radius: 4px;
  color: inherit;
  background: ${(props: any) => props.theme.dark ? '#383838' : '#f5f5f5'};
  cursor: pointer;
  &:disabled { opacity: 0.45; cursor: default; }
`;
