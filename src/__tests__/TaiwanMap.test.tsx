// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { attachTrackpadPinchGuard } from '../components/TaiwanMap';

describe('TaiwanMap MacBook 觸控板與滾輪縮放防護測試', () => {
  it('1. 收到 ctrlKey: true 觸控板捏合 wheel 事件時攔截預設整頁縮放，但不阻斷 Leaflet 接收事件', () => {
    const container = document.createElement('div');
    const child = document.createElement('div');
    container.appendChild(child);
    document.body.appendChild(container);

    const childWheelSpy = vi.fn();
    child.addEventListener('wheel', childWheelSpy);

    const cleanup = attachTrackpadPinchGuard(container);

    const pinchWheelEvent = new WheelEvent('wheel', {
      ctrlKey: true,
      deltaY: -40,
      cancelable: true,
      bubbles: true,
    });
    child.dispatchEvent(pinchWheelEvent);

    // 必須阻止瀏覽器整頁縮放，且事件依然正常傳達給容器內 Leaflet listener
    expect(pinchWheelEvent.defaultPrevented).toBe(true);
    expect(childWheelSpy).toHaveBeenCalledTimes(1);

    // 一般沒有 ctrlKey 的滾輪／兩指捲動事件不應被防護程式搶先 preventDefault
    const normalWheelEvent = new WheelEvent('wheel', {
      ctrlKey: false,
      deltaY: -40,
      cancelable: true,
      bubbles: true,
    });
    child.dispatchEvent(normalWheelEvent);
    expect(normalWheelEvent.defaultPrevented).toBe(false);
    expect(childWheelSpy).toHaveBeenCalledTimes(2);

    cleanup();
    container.remove();
  });

  it('2. 收到 Safari gesturestart / gesturechange 事件時攔截預設行為並依比例觸發縮放回呼', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const gestureZoomSpy = vi.fn();
    const cleanup = attachTrackpadPinchGuard(container, gestureZoomSpy);

    const startEvent = Object.assign(
      new Event('gesturestart', { cancelable: true, bubbles: true }),
      { scale: 1 }
    );
    container.dispatchEvent(startEvent);
    expect(startEvent.defaultPrevented).toBe(true);

    // 兩指張開放大超過門檻 (1.25 >= 1.18) -> 觸發 +1 放大
    const zoomInEvent = Object.assign(
      new Event('gesturechange', { cancelable: true, bubbles: true }),
      { scale: 1.25, clientX: 200, clientY: 160 }
    );
    container.dispatchEvent(zoomInEvent);
    expect(zoomInEvent.defaultPrevented).toBe(true);
    expect(gestureZoomSpy).toHaveBeenNthCalledWith(1, 1, 200, 160);

    // 從新基準 1.25 捏合縮小超過門檻 (0.8 / 1.25 = 0.64 <= 0.85) -> 觸發 -1 縮小
    const zoomOutEvent = Object.assign(
      new Event('gesturechange', { cancelable: true, bubbles: true }),
      { scale: 0.8, clientX: 210, clientY: 170 }
    );
    container.dispatchEvent(zoomOutEvent);
    expect(zoomOutEvent.defaultPrevented).toBe(true);
    expect(gestureZoomSpy).toHaveBeenNthCalledWith(2, -1, 210, 170);

    cleanup();

    // cleanup 後不再攔截事件或觸發縮放
    const afterCleanup = Object.assign(
      new Event('gesturestart', { cancelable: true, bubbles: true }),
      { scale: 1 }
    );
    container.dispatchEvent(afterCleanup);
    expect(afterCleanup.defaultPrevented).toBe(false);

    container.remove();
  });
});
