import * as fs from 'fs';
import * as path from 'path';
import type { TestInfo } from '@playwright/test';

export interface TrackedItem {
  tc: string;
  name: string;
  module: string;
  status: 'pass' | 'fail';
  createdAt: string;
}

const trackedItems: TrackedItem[] = [];

export function trackData(testInfo: TestInfo, name: string, module: string) {
  const match = testInfo.title.match(/^(TC[_-][A-Z0-9_]+)/);
  const tc = match ? match[1] : testInfo.title;
  const status = testInfo.status === 'passed' ? 'pass' : 'fail';
  trackedItems.push({ tc, name, module, status, createdAt: new Date().toISOString() });
}

export async function flushTrackedData() {
  if (trackedItems.length === 0) return;
  const filePath = path.resolve(__dirname, '../../docs/cleanup-data.json');
  const raw = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf-8')) : [];
  const existing = Array.isArray(raw) ? raw : [];
  fs.writeFileSync(filePath, JSON.stringify([...existing, ...trackedItems], null, 2), 'utf-8');
  trackedItems.length = 0;
}
