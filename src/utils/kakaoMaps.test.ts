import { describe, expect, it } from 'vitest';
import {
  KakaoLoadError,
  buildKakaoMapLink,
  describeKakaoLoadError,
  findScheduleAddress,
  resolveScheduleLocationNotes,
} from './kakaoMaps';

describe('describeKakaoLoadError', () => {
  it('스크립트 자체를 못 받은 경우 차단·네트워크 안내와 함께, 카카오 거절(HTTP 오류)일 때의 확인 사항도 안내', () => {
    const message = describeKakaoLoadError(new KakaoLoadError('SCRIPT_BLOCKED'));
    expect(message).toContain('광고');
    expect(message).toContain('인터넷 연결');
    expect(message).toContain('웹 도메인');
    expect(message).toContain('카카오맵');
  });

  it('스크립트는 받았지만 초기화되지 않은 경우(인증 실패 의심) 카카오 개발자 콘솔 안내', () => {
    for (const code of ['SDK_UNAVAILABLE', 'SERVICES_MISSING', 'TIMEOUT'] as const) {
      const message = describeKakaoLoadError(new KakaoLoadError(code));
      expect(message).toContain('웹 도메인');
      expect(message).toContain('카카오맵');
    }
  });

  it('알 수 없는 오류도 인증 안내로 처리', () => {
    expect(describeKakaoLoadError(new Error('x'))).toContain('인증에 실패');
  });
});

describe('buildKakaoMapLink Pure Function', () => {
  it('좌표가 둘 다 유한한 숫자면 길찾기 링크(link/to)를 생성한다', () => {
    const link = buildKakaoMapLink({
      name: '문콰이어 연습실',
      lat: 37.5665,
      lon: 126.978,
    });
    expect(link).toBe(
      `https://map.kakao.com/link/to/${encodeURIComponent('문콰이어 연습실')},37.5665,126.978`
    );
  });

  it('좌표가 없거나(null/undefined/NaN/Infinity) 유효하지 않으면 검색 링크(link/search)를 생성한다', () => {
    expect(buildKakaoMapLink({ name: '강남 연습실' })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent('강남 연습실')}`
    );
    expect(buildKakaoMapLink({ name: '홍대 합주실', lat: null, lon: undefined })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent('홍대 합주실')}`
    );
    expect(buildKakaoMapLink({ name: '합정 연습실', lat: NaN, lon: 126.9 })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent('합정 연습실')}`
    );
    expect(buildKakaoMapLink({ name: '신촌 연습실', lat: 37.5, lon: Infinity })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent('신촌 연습실')}`
    );
  });

  it('이름이 비어있거나 공백뿐이면 null을 반환한다', () => {
    expect(buildKakaoMapLink({ name: '', lat: 37.5, lon: 127.0 })).toBeNull();
    expect(buildKakaoMapLink({ name: '   ', lat: 37.5, lon: 127.0 })).toBeNull();
    expect(buildKakaoMapLink({ name: undefined })).toBeNull();
    expect(buildKakaoMapLink({ name: null })).toBeNull();
  });

  it('한글, 공백, 특수문자가 포함된 장소명을 올바르게 URL 인코딩한다', () => {
    const link = buildKakaoMapLink({
      name: '문콰이어 & 스튜디오 #1 (3층)',
      lat: 37.5,
      lon: 127.0,
    });
    expect(link).toBe(
      `https://map.kakao.com/link/to/${encodeURIComponent('문콰이어 & 스튜디오 #1 (3층)')},37.5,127`
    );
  });
});


describe('도로명 주소로 지도 열기', () => {
  const road = '서울특별시 종로구 세종대로 175';

  it('주소가 있으면 좌표·장소명보다 먼저 주소 검색 링크를 만든다', () => {
    expect(buildKakaoMapLink({ address: road, name: '연습실', lat: 37.5, lon: 127 })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent(road)}`
    );
  });

  it('주소가 공백뿐이면 기존 동작(좌표 길찾기·이름 검색)으로 돌아간다', () => {
    expect(buildKakaoMapLink({ address: '   ', name: '강남 연습실' })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent('강남 연습실')}`
    );
  });

  it('주소만 있고 장소명이 없어도 링크를 만든다', () => {
    expect(buildKakaoMapLink({ address: road })).toBe(
      `https://map.kakao.com/link/search/${encodeURIComponent(road)}`
    );
  });

  it('findScheduleAddress: 장소 id가 같거나 이름이 정확히 같은 프리셋의 주소만 쓴다', () => {
    const presets = [
      { id: 'a', name: '제1연습실', address: road },
      { id: 'b', name: '제2연습실', address: ' 부산 중구 1 ' },
      { id: 'c', name: '주소 없는 곳' },
    ];
    expect(findScheduleAddress({ locationId: 'a', locationName: '아무 이름' }, presets)).toBe(road);
    expect(findScheduleAddress({ locationName: ' 제2연습실 ' }, presets)).toBe('부산 중구 1');
    expect(findScheduleAddress({ locationName: '주소 없는 곳' }, presets)).toBeUndefined();
    // 기본 장소로 바꿔치기하지 않는다
    expect(findScheduleAddress({ locationName: '모르는 곳' }, presets)).toBeUndefined();
  });
});

describe('resolveScheduleLocationNotes', () => {
  const presets = [
    {
      id: 'loc_default',
      name: '문콰이어 기본연습실',
      address: '서울시 마포구 1',
      detailAddress: '기본 3층',
      entranceNote: '기본 안내',
      isDefault: true,
    },
    {
      id: 'loc_2',
      name: '대경빌딩 연습실',
      address: '서울시 종로구 2',
      detailAddress: '지하 1층',
      entranceNote: '1번 출구 직진\n우측 지하 계단',
    },
    {
      id: 'loc_only_detail',
      name: '상세주소만 있는 곳',
      detailAddress: '2층 201호',
    },
    {
      id: 'loc_only_note',
      name: '찾아오는 길만 있는 곳',
      entranceNote: '후문 주차장 옆 계단',
    },
  ];

  it('일정 자체의 detailAddress와 entranceNote가 있으면 둘 다 반환한다', () => {
    expect(
      resolveScheduleLocationNotes(
        {
          locationName: '외부 장소',
          detailAddress: '4층',
          entranceNote: '정문 엘리베이터',
        },
        presets
      )
    ).toEqual({
      detailAddress: '4층',
      entranceNote: '정문 엘리베이터',
    });
  });

  it('일정의 detailAddress가 공백뿐이면 일치하는 프리셋의 detailAddress로 fallback한다', () => {
    expect(
      resolveScheduleLocationNotes(
        {
          locationId: 'loc_2',
          locationName: '대경빌딩 연습실',
          detailAddress: '   ',
        },
        presets
      )
    ).toEqual({
      detailAddress: '지하 1층',
      entranceNote: '1번 출구 직진\n우측 지하 계단',
    });
  });

  it('미등록 장소명은 isDefault 프리셋으로 오매칭하지 않고 모두 undefined를 반환한다', () => {
    expect(
      resolveScheduleLocationNotes(
        {
          locationName: '외부 카페',
        },
        presets
      )
    ).toEqual({
      detailAddress: undefined,
      entranceNote: undefined,
    });
  });

  it('detailAddress 또는 entranceNote 중 한쪽만 있으면 존재하는 항목만 반환한다', () => {
    expect(
      resolveScheduleLocationNotes({ locationId: 'loc_only_detail', locationName: '상세주소만 있는 곳' }, presets)
    ).toEqual({
      detailAddress: '2층 201호',
      entranceNote: undefined,
    });

    expect(
      resolveScheduleLocationNotes({ locationId: 'loc_only_note', locationName: '찾아오는 길만 있는 곳' }, presets)
    ).toEqual({
      detailAddress: undefined,
      entranceNote: '후문 주차장 옆 계단',
    });
  });

  it('entranceNote의 개행 문자를 유지한다', () => {
    const result = resolveScheduleLocationNotes(
      {
        locationName: '대경빌딩 연습실',
        entranceNote: '  1번 출구 직진\n우측 지하 계단  ',
      },
      presets
    );
    expect(result.entranceNote).toBe('1번 출구 직진\n우측 지하 계단');
  });
});
