import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeInput,
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  submitForm,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import { sheetsService } from '../../services/sheets';
import type { Member } from '../../types/rollbook';
import { LegacyPhoneBindingForm } from './LegacyPhoneBindingForm';

const member = {
  id: 'mem_1',
  name: '김단원',
  part: '소프라노',
  memberStatus: '정단원',
  role: 'MEMBER',
  phone: '',
  phoneLast4: '4240',
  createdAt: '',
  status: 'ACTIVE',
  joinedAt: '2026-01-01',
} as Member;

describe('LegacyPhoneBindingForm', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([member]);
    vi.spyOn(sheetsService, 'getParts').mockReturnValue(['소프라노']);
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('틀린 번호를 넣어도 명부에 등록된 뒷자리를 알려 주지 않는다', () => {
    act(() => {
      mounted.root.render(<LegacyPhoneBindingForm onSuccess={vi.fn()} onBack={vi.fn()} />);
    });
    act(() =>
      clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('김단원'))!)
    );
    act(() =>
      changeInput(
        collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'legacy-phone-input')!,
        '01011119999'
      )
    );
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    const text = getTextContent(mounted.container);
    expect(text).toContain('일치하지 않습니다');
    expect(text).not.toContain('4240');
    expect(text).not.toContain('9999');
  });
});
