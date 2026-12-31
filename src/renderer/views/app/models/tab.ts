import { observable, computed, makeObservable } from 'mobx';
import * as React from 'react';
import { ipcRenderer } from '~/renderer/desktop';

import store from '~/renderer/views/app/store';
import {
  TABS_PADDING,
  TAB_ANIMATION_DURATION,
} from '~/renderer/views/app/constants';
import { colors } from '~/renderer/constants';

let pos = 0;

export class Tab {
  public id: number;

  public isDragging = false;

  public title = 'New tab';

  public favicon = '';

  public width = 0;

  public position = pos++;

  public background: string = colors.teal['500'];

  public _inputVisible = false;

  public left = 0;
  public tempPosition = this.position;
  public isHidden = false;

  public isClosing = false;
  public ref = React.createRef<HTMLDivElement>();
  public inputRef = React.createRef<HTMLInputElement>();
  public removeTimeout: any;
  public customTitle = false;

  public get inputVisible() {
    return this._inputVisible;
  }

  public set inputVisible(toggle: boolean) {
    this._inputVisible = toggle;

    if (toggle) {
      requestAnimationFrame(() => {
        const input = this.inputRef.current;
        if (!input || !this._inputVisible || this.isClosing || this.isHidden) return;
        input.value = this.title;
        input.focus();
        input.select();
      });
    }
  }

  public get isSelected() {
    return store.tabsStore.selectedTabId === this.id;
  }

  public get isHovered() {
    return store.tabsStore.hoveredTabId === this.id;
  }

  public get borderVisible() {
    const { nextTab } = this;

    if (
      (nextTab && (nextTab.isHovered || nextTab.isSelected)) ||
      this.isSelected ||
      this.isHovered
    ) {
      return false;
    }

    return true;
  }

  public get isExpanded() {
    return this.isHovered || this.isSelected || !store.tabsStore.scrollable;
  }

  public get isIconSet() {
    return this.favicon !== '';
  }

  public constructor(id: number, title: string, icon: Uint8Array, active = true) {
    this.id = id;
    this.title = title;
    this.setIcon(icon);

    // Creation is a host state update; a delayed notification must not
    // request native focus and undo a more recent user selection.
    if (active) this.select(false);

    makeObservable(this, { id: observable, isDragging: observable, title: observable, favicon: observable, width: observable, position: observable, background: observable, _inputVisible: observable, isHidden: observable, inputVisible: computed, isSelected: computed, isHovered: computed, borderVisible: computed, isExpanded: computed, isIconSet: computed });
  }

  public setIcon(icon: Uint8Array) {
    if (this.favicon) URL.revokeObjectURL(this.favicon);
    this.favicon = icon?.length ? URL.createObjectURL(new Blob([new Uint8Array(icon)])) : '';
  }

  public get nextTab() {
    const tabs = store.tabsStore.tabs
      .filter((tab) => !tab.isClosing && !tab.isHidden)
      .slice()
      .sort((a, b) => a.position - b.position);

    const i = tabs.indexOf(this);
    const nextTab = tabs[i + 1];
    return nextTab;
  }

  public get previousTab() {
    const tabs = store.tabsStore.tabs
      .filter((tab) => !tab.isClosing && !tab.isHidden)
      .slice()
      .sort((a, b) => a.position - b.position);

    const i = tabs.indexOf(this);
    const previousTab = tabs[i - 1];
    return previousTab;
  }

  public select(notifyHost = true) {
    if (!this.isClosing && !this.isHidden) {
      store.tabsStore.selectedTabId = this.id;

      if (notifyHost) ipcRenderer.send('select-window', this.id);
    }
  }

  public getWidth(containerWidth: number = null, tabs: Tab[] = null) {
    if (containerWidth === null) {
      containerWidth = store.tabsStore.containerWidth;
    }

    if (tabs === null) {
      tabs = store.tabsStore.tabs.slice();
    }

    const width = containerWidth / tabs.length - TABS_PADDING;

    if (width > 200) {
      return 200;
    }
    if (width < 72) {
      return 72;
    }

    return width;
  }

  public getLeft(reordering = false, calcNewLeft = false) {
    const tabs = store.tabsStore.tabs.filter((tab) => !tab.isHidden).slice();

    if (reordering) {
      tabs.sort((a, b) => a.tempPosition - b.tempPosition);
    } else {
      tabs.sort((a, b) => a.position - b.position);
    }

    const index = tabs.indexOf(this);

    let left = 0;
    for (let i = 0; i < index; i++) {
      left += (calcNewLeft ? this.getWidth() : tabs[i].width) + TABS_PADDING;
    }

    return left;
  }

  public setLeft(left: number, animation: boolean) {
    store.tabsStore.animateProperty('x', this.ref.current, left, animation);
    this.left = left;
  }

  public setWidth(width: number, animation: boolean) {
    store.tabsStore.animateProperty(
      'width',
      this.ref.current,
      width,
      animation,
    );
    this.width = width;
  }

  public close(notifyHost = true) {
    if (this.isClosing) return;
    const tabs = store.tabsStore.tabs
      .filter((tab) => !tab.isClosing && !tab.isHidden)
      .slice()
      .sort((a, b) => a.position - b.position);

    if (notifyHost) ipcRenderer.send('detach-window', this.id);

    const selected = store.tabsStore.selectedTabId === this.id;

    const notClosingTabs = tabs.filter((x) => !x.isClosing);
    let index = notClosingTabs.indexOf(this);

    store.tabsStore.resetRearrangeTabsTimer();

    this.isClosing = true;
    if (notClosingTabs.length - 1 === index) {
      const previousTab = tabs[index - 1];
      if (previousTab) {
        this.setLeft(previousTab.getLeft(false, true) + this.getWidth(), true);
      }
      store.tabsStore.updateTabsBounds(true);
    }

    this.setWidth(0, true);
    store.tabsStore.setTabsLefts(true);

    if (selected) {
      index = tabs.indexOf(this);

      if (
        index + 1 < tabs.length &&
        !tabs[index + 1].isClosing &&
        !store.tabsStore.scrollable
      ) {
        const nextTab = tabs[index + 1];
        nextTab.select();
      } else if (index - 1 >= 0 && !tabs[index - 1].isClosing) {
        const prevTab = tabs[index - 1];
        prevTab.select();
      }
    }

    this.removeTimeout = setTimeout(() => {
      if (this.favicon) URL.revokeObjectURL(this.favicon);
      store.tabsStore.removeTab(this);
    }, TAB_ANIMATION_DURATION * 1000);
  }
}
