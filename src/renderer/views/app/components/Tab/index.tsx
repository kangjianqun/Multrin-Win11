import { observer } from 'mobx-react-lite';
import * as React from 'react';

import { Tab } from '~/renderer/views/app/models';
import store from '~/renderer/views/app/store';
import {
  StyledTab,
  StyledContent,
  StyledIcon,
  StyledTitle,
  StyledClose,
  StyledBorder,
  StyledOverlay,
  StyledInput,
} from './style';
import { shadeBlendConvert } from '../../utils';
import { remote } from 'electron';

const removeTab = (tab: Tab) => () => {
  tab.close();
};

const onContextMenu = (tab: Tab) => () => {
  const tabs = store.tabsStore.tabs.filter((item) => !item.isHidden && !item.isClosing)
    .slice().sort((a, b) => a.position - b.position);

  const menu = remote.Menu.buildFromTemplate([
    { label: '隐藏标签', click: () => store.tabsStore.hideTab(tab) },
    {
      label: 'Edit title',
      click: () => {
        tab.inputVisible = true;
      },
    },
    {
      type: 'separator',
    },
    {
      label: 'Close tab',
      click: () => {
        tab.close();
      },
    },
    {
      label: 'Close other tabs',
      click: () => {
        for (const t of tabs) {
          if (t !== tab) {
            t.close();
          }
        }
      },
    },
    {
      label: 'Close tabs from left',
      click: () => {
        for (let i = tabs.indexOf(tab) - 1; i >= 0; i--) {
          tabs[i].close();
        }
      },
    },
    {
      label: 'Close tabs from right',
      click: () => {
        for (let i = tabs.length - 1; i > tabs.indexOf(tab); i--) {
          tabs[i].close();
        }
      },
    },
  ]);

  menu.popup();
};

const onCloseMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
  e.stopPropagation();
};

const onPointerDown = (tab: Tab) => (e: React.PointerEvent<HTMLDivElement>) => {
  const { pageX } = e;

  if (e.button !== 0) return;

  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
  // Keep focus in the toolbar until release, otherwise the hosted app can
  // steal subsequent pointer events while this tab is being reordered.
  for (const item of store.tabsStore.tabs) item.tempPosition = item.position;
  store.tabsStore.lastMouseX = pageX;
  store.tabsStore.isDragging = true;
  store.tabsStore.mouseStartX = pageX;
  store.tabsStore.tabStartX = tab.left;
  store.tabsStore.draggedTab = tab;

  store.tabsStore.lastScrollLeft =
    store.tabsStore.containerRef.current.scrollLeft;
};

const onMouseEnter = (tab: Tab) => () => {
  if (!store.tabsStore.isDragging) {
    store.tabsStore.hoveredTabId = tab.id;
  }
};

const onMouseLeave = () => {
  store.tabsStore.hoveredTabId = -1;
};

const applyEdit = (tab: Tab) => {
  tab.title = tab.inputRef.current.value;
  tab.inputVisible = false;
  tab.customTitle = true;
};

const onInputBlur = (tab: Tab) => () => {
  applyEdit(tab);
};

const onKeyDown = (tab: Tab) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter' || e.key === 'Escape') {
    applyEdit(tab);
  }
};

const onDragOver = (tab: Tab) => () => {
  tab.select();
};

const Content = observer(({ tab }: { tab: Tab }) => {
  return (
    <StyledContent collapsed={tab.isExpanded}>
      {tab.favicon !== '' && (
        <StyledIcon
          isIconSet={tab.favicon !== ''}
          style={{ backgroundImage: `url(${tab.favicon})` }}
        />
      )}
      <StyledInput
        onPointerDown={(e) => e.stopPropagation()}
        onBlur={onInputBlur(tab)}
        onKeyDown={onKeyDown(tab)}
        ref={tab.inputRef}
        style={{ display: tab.inputVisible ? 'block' : 'none' }}
      ></StyledInput>
      <StyledTitle
        isIcon={tab.isIconSet}
        style={{
          color: store.foreground,
        }}
      >
        {tab.title}
      </StyledTitle>
    </StyledContent>
  );
});

const Close = observer(({ tab }: { tab: Tab }) => {
  return (
    <StyledClose
      onMouseDown={onCloseMouseDown}
      onPointerDown={onCloseMouseDown}
      onClick={removeTab(tab)}
      visible={tab.isExpanded}
    />
  );
});

const Border = observer(({ tab }: { tab: Tab }) => {
  return <StyledBorder visible={tab.borderVisible} />;
});

const Overlay = observer(({ tab }: { tab: Tab }) => {
  return (
    <StyledOverlay
      hovered={tab.isHovered}
      style={{
        backgroundColor: tab.isSelected
          ? shadeBlendConvert(
              store.settings.dark ? 0.3 : 0.5,
              tab.background,
              store.background,
            )
          : store.settings.dark
          ? 'rgba(255, 255, 255, 0.15)'
          : 'rgba(0, 0, 0, 0.04)',
      }}
    />
  );
});

export default observer(({ tab }: { tab: Tab }) => {
  return (
    <StyledTab
      onDragOver={onDragOver(tab)}
      selected={tab.isSelected}
      hovered={tab.isHovered}
      onContextMenu={onContextMenu(tab)}
      onPointerDown={onPointerDown(tab)}
      onMouseEnter={onMouseEnter(tab)}
      onMouseLeave={onMouseLeave}
      isClosing={tab.isClosing}
      ref={tab.ref}
      style={{
        zIndex: tab.isDragging ? 3 : tab.isSelected ? 2 : 1,
        backgroundColor: tab.isSelected
          ? shadeBlendConvert(
              store.settings.dark ? 0.4 : 0.6,
              tab.background,
              store.background,
            )
          : 'transparent',
      }}
    >
      <Content tab={tab} />
      <Close tab={tab} />
      <Border tab={tab} />
      <Overlay tab={tab} />
    </StyledTab>
  );
});
