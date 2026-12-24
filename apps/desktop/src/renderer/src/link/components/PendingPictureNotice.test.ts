import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PendingPictureNotice, pictureWarning } from './PendingPictureNotice';

it('正常编辑不发提示，无法确认 OBS 版本时顶栏保留原因，轨道不因通知改变位置', () => {
  expect(pictureWarning(null)).toBe('');
  expect(pictureWarning({ tone: 'info', text: '正在送到 OBS', detail: '修改会自动生效' })).toBe('');
  const notice = { tone: 'warning', text: '无法确认 OBS 按哪一版时间线在播', detail: '没有收到画面回执。' } as const;
  expect(pictureWarning(notice)).toBe('无法确认 OBS 按哪一版时间线在播。没有收到画面回执。');
  expect(renderToStaticMarkup(createElement(PendingPictureNotice, { notice, notify: vi.fn() }))).toBe('');
});
