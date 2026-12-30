import * as React from 'react';

import { Root, Thumb } from './style';

interface Props {
  getContainer: () => HTMLDivElement;
  visible: boolean;
  enabled: boolean;
}

interface State {
  visible: boolean;
  thumbWidth: number;
  thumbLeft: number;
}

export default class HorizontalScrollbar extends React.Component<Props, State> {
  public state: State = {
    visible: false,
    thumbWidth: 0,
    thumbLeft: 0,
  };

  private scrollData = {
    dragging: false,
    mouseStartX: 0,
    startLeft: 0,
  };

  private container: HTMLDivElement;
  private isScrollingToEnd: boolean = false;
  private scrollTimeout: any;
  private unmounted = false;
  private measureFrame: number;
  private scrollFrame: number;
  private resizeObserver: any;
  private mutationObserver: MutationObserver;

  public componentDidMount() {
    this.container = this.props.getContainer();

    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.container.addEventListener('wheel', this.onWheel);
    this.container.addEventListener('scroll', this.scheduleMeasurement);
    window.addEventListener('resize', this.scheduleMeasurement);
    const Resize = (window as any).ResizeObserver;
    if (Resize) {
      this.resizeObserver = new Resize(this.scheduleMeasurement);
      this.resizeObserver.observe(this.container);
    }
    this.mutationObserver = new MutationObserver(this.scheduleMeasurement);
    this.mutationObserver.observe(this.container, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['style', 'class'],
    });
    this.unmounted = false;

    this.resizeScrollbar();
  }

  public componentWillUnmount() {
    this.unmounted = true;
    this.stopScrolling();
    cancelAnimationFrame(this.measureFrame);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.mutationObserver) this.mutationObserver.disconnect();
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.container.removeEventListener('wheel', this.onWheel);
    this.container.removeEventListener('scroll', this.scheduleMeasurement);
    window.removeEventListener('resize', this.scheduleMeasurement);
  }

  public shouldComponentUpdate(nextProps: Props, nextState: State) {
    if (
      this.state.visible !== nextState.visible ||
      this.props.enabled !== nextProps.enabled
    ) {
      return true;
    }

    if (nextState.visible && this.props.visible !== nextProps.visible) {
      return true;
    }

    if (nextProps.visible && nextState.visible) {
      if (
        this.state.thumbLeft !== nextState.thumbLeft ||
        this.state.thumbWidth !== nextState.thumbWidth
      ) {
        return true;
      }
    }

    return false;
  }

  public componentDidUpdate(previous: Props) {
    if (previous.enabled !== this.props.enabled) {
      if (!this.props.enabled) this.stopScrolling();
      this.scheduleMeasurement();
    }
  }

  private scheduleMeasurement = () => {
    if (this.unmounted || this.measureFrame !== undefined) return;
    this.measureFrame = requestAnimationFrame(() => {
      this.measureFrame = undefined;
      this.resizeScrollbar();
    });
  };

  public resizeScrollbar = () => {
    if (this.unmounted || !this.container) return;
    const { scrollWidth, offsetWidth, scrollLeft } = this.container;
    const width = Math.max(offsetWidth, scrollWidth);
    const next = {
      thumbLeft: width > 0 ? Math.max(0, Math.min(scrollLeft, width - offsetWidth)) / width * offsetWidth : 0,
      thumbWidth: width > 0 ? offsetWidth ** 2 / width : 0,
      visible: offsetWidth > 0 && scrollWidth > offsetWidth,
    };
    if (this.state.thumbLeft !== next.thumbLeft || this.state.thumbWidth !== next.thumbWidth || this.state.visible !== next.visible) {
      this.setState(next);
    }
  };

  private stopScrolling() {
    this.isScrollingToEnd = false;
    clearTimeout(this.scrollTimeout);
    cancelAnimationFrame(this.scrollFrame);
  }

  public onWheel = (e: any) => {
    if (!this.container) return;

    const { deltaX, deltaY } = e;
    const { scrollLeft } = this.container;

    const delta = Math.abs(deltaX) >= Math.abs(deltaY) ? deltaX : -deltaY;
    const target = delta / 2;

    this.stopScrolling();

    this.container.scrollLeft = scrollLeft + target;
    this.scheduleMeasurement();
  };

  public onMouseUp = () => {
    this.scrollData = {
      ...this.scrollData,
      dragging: false,
    };
  };

  public onMouseMove = (e: any) => {
    if (this.scrollData.dragging && this.container && this.container.offsetWidth > 0) {
      const { startLeft, mouseStartX } = this.scrollData;
      const { offsetWidth, scrollWidth } = this.container;
      this.container.scrollLeft =
        ((startLeft + e.pageX - mouseStartX) / offsetWidth) * scrollWidth;
      this.scheduleMeasurement();
    }
  };

  public onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    this.stopScrolling();

    this.scrollData = {
      ...this.scrollData,
      dragging: true,
      mouseStartX: e.pageX,
      startLeft: this.state.thumbLeft,
    };
  };

  public scrollToEnd = (milliseconds: number) => {
    if (!this.props.enabled || this.unmounted || !this.container) return;

    const frame = () => {
      if (!this.isScrollingToEnd || this.unmounted) return;
      this.container.scrollLeft = this.container.scrollWidth;
      this.scheduleMeasurement();
      this.scrollFrame = requestAnimationFrame(frame);
    };

    if (!this.isScrollingToEnd) {
      this.isScrollingToEnd = true;
      frame();
    }

    clearTimeout(this.scrollTimeout);

    this.scrollTimeout = setTimeout(() => {
      this.stopScrolling();
    }, milliseconds);
  };

  public render() {
    const { visible, thumbWidth, thumbLeft } = this.state;
    const { enabled } = this.props;

    return (
      <Root $visible={visible && enabled}>
        <Thumb
          style={{
            width: thumbWidth,
            left: thumbLeft,
          }}
          $visible={this.props.visible}
          onMouseDown={this.onMouseDown}
        />
      </Root>
    );
  }
}
