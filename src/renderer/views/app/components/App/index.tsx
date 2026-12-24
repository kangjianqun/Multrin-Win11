import { observer } from 'mobx-react-lite';
import { hot } from 'react-hot-loader/root';
import * as React from 'react';
import { createGlobalStyle, ThemeProvider } from 'styled-components';

import { Toolbar } from '../Toolbar';
import { Info, Icon, Handle } from './style';
import { Style } from '~/renderer/views/app/style';
import store from '../../store';

const GlobalStyle = createGlobalStyle`${Style}`;

export const App = hot(
  observer(() => {
    return (
      <ThemeProvider
        theme={{
          dark: store.settings.dark,
          background: store.background,
          foreground: store.foreground,
        }}
      >
        <React.Fragment>
          <GlobalStyle />
          <Handle />
          <Toolbar />
          <Info visible={store.tabsStore.tabs.filter(tab => !tab.isHidden && !tab.isClosing).length === 0}>
            <Icon /> {store.tabsStore.tabs.some(tab => tab.isHidden) ? '所有标签已隐藏，请通过 ⋯ 菜单恢复' : 'Drop windows here'}
          </Info>
        </React.Fragment>
      </ThemeProvider>
    );
  }),
);
