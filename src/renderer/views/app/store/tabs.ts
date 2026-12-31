import { observable, makeObservable } from 'mobx';
import * as React from 'react';
import { gsap } from 'gsap';

import { Tab } from '~/renderer/views/app/models';

import {
  TAB_ANIMATION_DURATION,
  TABS_PADDING,
  TAB_ANIMATION_EASING,
} from '~/renderer/views/app/constants';

import HorizontalScrollbar from '~/renderer/views/app/components/HorizontalScrollbar';
import store from '../store';
import { ipcRenderer } from '~/renderer/desktop';
import { getColorBrightness } from '../utils';

export class TabsStore {
  public isDragging = false;

  public scrollbarVisible = false;

  public selectedTabId: number;

  public hoveredTabId: number;

  public tabs: Tab[] = [];

  public scrollable = false;

  public lastScrollLeft = 0;
  public lastMouseX = 0;
  public mouseStartX = 0;
  public tabStartX = 0;
  public draggedTab: Tab;

  public scrollbarRef = React.createRef<HorizontalScrollbar>();
  public containerRef = React.createRef<HTMLDivElement>();

  private rearrangeTabsTimer: ReturnType<typeof setTimeout>;

  public constructor() {
    window.addEventListener('pointerup', this.onMouseUp);
    window.addEventListener('pointercancel', this.cancelDrag);
    window.addEventListener('blur', this.cancelDrag);
    window.addEventListener('pointermove', this.onMouseMove);
    window.addEventListener('resize', this.onResize);

    ipcRenderer.on('add-tab', (e: any, options: any) => {
      const tab = this.tabs.find((x) => x.id === options.id);

      if (tab) {
        tab.isClosing = false;
        store.tabsStore.updateTabsBounds(true);
        clearTimeout(tab.removeTimeout);

        if (options.active) {
          tab.select(false);
        }
      } else {
        this.addTab(options.id, options.title, options.icon, options.active !== false);
      }
    });

    ipcRenderer.on('remove-tab', (e: any, id: number) => {
      const tab = this.getTabById(id);
      if (tab) {
        tab.close(false);
      }
    });

    ipcRenderer.on('update-tab-icon', (_event, data: { id: number; icon: Uint8Array }) => {
      const tab = this.tabs.find(item => item.id === data.id && !item.isClosing);
      if (tab) tab.setIcon(data.icon);
    });

    ipcRenderer.on('update-tab-title', (e: any, data: any) => {
      const tab = this.getTabById(data.id);
      if (tab && !tab.customTitle) {
        tab.title = data.title;
      }
    });

    ipcRenderer.on('select-tab', (e: any, id: number) => {
      const tab = this.getTabById(id);
      if (tab) {
        tab.select(false);
      }
    });

    ipcRenderer.on('hidden-tabs-state', (e: any, state: { ids: number[]; selectedId: number }) => {
      this.cancelDrag();
      for (const tab of this.tabs) tab.isHidden = state.ids.includes(tab.id);
      this.selectedTabId = state.selectedId;
      this.updateTabsBounds(false);
    });

    ipcRenderer.on('next-tab', () => {
      this.selectNextTab();
    });

    ipcRenderer.on('previous-tab', () => {
      this.selectPreviousTab();
    });

    ipcRenderer.on('select-tab-number', (e: any, number: number) => {
      this.selectTabByNumber(number);
    });

    ipcRenderer.on('tab-menu-action', (e: unknown, request: { id: number; action: string }) => {
      const tab = this.getTabById(request.id);
      if (!tab || tab.isHidden) return;
      const tabs = this.tabs.filter(item => !item.isHidden && !item.isClosing)
        .slice().sort((a, b) => a.position - b.position);
      const index = tabs.indexOf(tab);
      if (request.action === 'hide') this.hideTab(tab);
      else if (request.action === 'edit') tab.inputVisible = true;
      else if (request.action === 'close') tab.close();
      else if (request.action === 'close-others') tabs.filter(item => item !== tab).forEach(item => item.close());
      else if (request.action === 'close-left') tabs.slice(0, index).forEach(item => item.close());
      else if (request.action === 'close-right') tabs.slice(index + 1).reverse().forEach(item => item.close());
    });

    ipcRenderer.on('tab-background', (e, id: number, bg) => {
      const tab = this.getTabById(id);
      if (tab) {
        if (getColorBrightness(bg) < 170) {
          tab.background = bg;
        }
      }
    });

    makeObservable(this, { isDragging: observable, scrollbarVisible: observable, selectedTabId: observable, hoveredTabId: observable, tabs: observable, scrollable: observable });
  }

  public get firstTab() {
    const tabs = store.tabsStore.tabs
      .slice()
      .sort((a, b) => a.position - b.position);

    const tab = tabs.find((item) => !item.isClosing && !item.isHidden);

    return tab;
  }

  public get lastTab() {
    const tabs = store.tabsStore.tabs
      .slice()
      .sort((a, b) => a.position - b.position);

    const tab = tabs.filter((item) => !item.isClosing && !item.isHidden).pop();

    return tab;
  }

  public resetRearrangeTabsTimer() {
    clearTimeout(this.rearrangeTabsTimer);
    this.rearrangeTabsTimer = setTimeout(() => this.updateTabsBounds(true), 3000);
  }

  public onResize = (e: Event) => {
    if (e.isTrusted) {
      store.tabsStore.updateTabsBounds(false);
    }
  };

  public get containerWidth() {
    if (this.containerRef.current) {
      return this.containerRef.current.offsetWidth;
    }
    return 0;
  }

  public get selectedTab() {
    return this.getTabById(this.selectedTabId);
  }

  public get hoveredTab() {
    return this.getTabById(this.hoveredTabId);
  }

  public getTabById(id: number) {
    return this.tabs.find((x) => x.id === id && !x.isClosing);
  }

  public addTab(id: number, title: string, icon: Uint8Array, active = true) {
    const tab = new Tab(id, title, icon, active);
    this.tabs.push(tab);

    requestAnimationFrame(() => {
      if (tab.isClosing || tab.isHidden) return;
      tab.setLeft(tab.getLeft(), false);
      this.updateTabsBounds(true);

      if (this.scrollbarRef.current) this.scrollbarRef.current.scrollToEnd(TAB_ANIMATION_DURATION * 1000);
    });

    return tab;
  }

  public removeTab(tab: Tab) {
    (this.tabs as any).remove(tab);
  }

  public updateTabsBounds(animation: boolean) {
    this.setTabsWidths(animation);
    this.setTabsLefts(animation);
  }

  public setTabsWidths(animation: boolean) {
    const tabs = this.tabs.filter((x) => !x.isClosing && !x.isHidden);

    const containerWidth = this.containerWidth;
    this.scrollable = false;

    for (const tab of tabs) {
      const width = tab.getWidth(containerWidth, tabs);
      tab.setWidth(width, animation);

      this.scrollable = width === 72;
    }
  }

  public setTabsLefts(animation: boolean) {
    const tabs = this.tabs
      .filter((x) => !x.isClosing && !x.isHidden)
      .slice()
      .sort((a, b) => a.position - b.position);

    let left = 0;

    for (const tab of tabs) {
      tab.setLeft(left, animation);

      left += tab.width + TABS_PADDING;
    }


  }

  public replaceTab(firstTab: Tab, secondTab: Tab) {
    const position1 = firstTab.tempPosition;

    secondTab.setLeft(firstTab.getLeft(true), true);

    firstTab.tempPosition = secondTab.tempPosition;
    secondTab.tempPosition = position1;
  }

  public getTabsToReplace(callingTab: Tab, direction: string) {
    let tabs = this.tabs
      .slice()
      .filter((tab) => !tab.isClosing && !tab.isHidden)
      .sort((a, b) => a.tempPosition - b.tempPosition);

    const index = tabs.indexOf(callingTab);

    if (direction === 'left') {
      for (let i = index - 1; i >= 0; i--) {
        const tab = tabs[i];
        if (callingTab.left <= tab.width / 2 + tab.left) {
          this.replaceTab(tabs[i + 1], tab);
          tabs = tabs.sort((a, b) => a.tempPosition - b.tempPosition);
        } else {
          break;
        }
      }
    } else if (direction === 'right') {
      for (let i = index + 1; i < tabs.length; i++) {
        const tab = tabs[i];
        if (callingTab.left + callingTab.width >= tab.width / 2 + tab.left) {
          this.replaceTab(tabs[i - 1], tab);
          tabs = tabs.sort((a, b) => a.tempPosition - b.tempPosition);
        } else {
          break;
        }
      }
    }
  }

  public onMouseUp = () => this.finishDrag(true);

  public cancelDrag = () => this.finishDrag(false);

  private finishDrag(select: boolean) {
    if (!this.isDragging || !this.draggedTab) return;
    const tab = this.draggedTab;
    this.isDragging = false;
    this.draggedTab = null;
    for (const item of this.tabs) {
      if (select) item.position = item.tempPosition;
      else item.tempPosition = item.position;
    }
    tab.isDragging = false;
    this.setTabsLefts(true);
    if (select && !tab.isClosing && !tab.isHidden) tab.select();
  }

  public onMouseMove = (e: any) => {
    const { draggedTab } = this;

    if (this.isDragging && draggedTab && this.containerRef.current) {
      const container = this.containerRef;
      const {
        tabStartX,
        mouseStartX,
        lastMouseX,
        lastScrollLeft,
      } = store.tabsStore;

      const boundingRect = container.current.getBoundingClientRect();

      if (Math.abs(e.pageX - mouseStartX) < 5) {
        return;
      }

      draggedTab.isDragging = true;

      const newLeft =
        tabStartX +
        e.pageX -
        mouseStartX -
        (lastScrollLeft - container.current.scrollLeft);

      let left = Math.max(0, newLeft);

      const maxLeft = Math.max(0,
        boundingRect.width + container.current.scrollLeft - draggedTab.width - 2 * TABS_PADDING,
      );
      left = Math.min(left, maxLeft);

      draggedTab.setLeft(left, false);

      this.getTabsToReplace(
        draggedTab,
        lastMouseX - e.pageX >= 1 ? 'left' : 'right',
      );

      this.lastMouseX = e.pageX;
    }
  };

  public animateProperty(
    property: string,
    obj: any,
    value: number,
    animation: boolean,
  ) {
    if (obj) {
      const props: any = {
        ease: animation ? TAB_ANIMATION_EASING : null,
      };
      props[property] = value;
      gsap.to(obj, { ...props, duration: animation ? TAB_ANIMATION_DURATION : 0 });
    }
  }

  public hideTab(tab: Tab) {
    if (tab.isHidden || tab.isClosing) return;
    const visible = this.tabs.filter((item) => !item.isHidden && !item.isClosing)
      .slice().sort((a, b) => a.position - b.position);
    const index = visible.indexOf(tab);
    const next = visible[index + 1] || visible[index - 1];
    ipcRenderer.send('hide-tab', tab.id, next ? next.id : null);
  }

  public selectTabByNumber(number: number) {
    if (this.isDragging || !Number.isInteger(number) || number < 1 || number > 9) return;
    const tabs = this.tabs.filter((tab) => !tab.isHidden && !tab.isClosing)
      .slice().sort((a, b) => a.position - b.position);
    const target = tabs[number - 1];
    if (target && target.id !== this.selectedTabId) target.select();
  }

  public selectNextTab() {
    const { selectedTab } = this;
    if (selectedTab) {
      const { nextTab } = selectedTab;

      if (nextTab) {
        nextTab.select();
      } else {
        if (this.firstTab) this.firstTab.select();
      }
    }
  }

  public selectPreviousTab() {
    const { selectedTab } = this;
    if (selectedTab) {
      const { previousTab } = selectedTab;

      if (previousTab) {
        previousTab.select();
      } else {
        if (this.lastTab) this.lastTab.select();
      }
    }
  }


}
