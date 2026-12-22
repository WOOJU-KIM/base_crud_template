import dashboard2Html from './dashboard2.html?raw';

/**
 * 대시보드2 — WOODY가 붙여넣은 FAB M14 · DC Test HTML을 그대로 임베드한 비교용 페이지.
 * 기존 메인(00)과 나란히 비교하기 위한 것으로, 인터랙션은 HTML 내부 스크립트가 담당한다.
 */
export function Dashboard2Page() {
  return (
    <div style={{ height: '100%', minHeight: 0, display: 'flex' }}>
      <iframe
      title="대시보드2 — FAB M14 DC 측정 라인운영 & 병목 인사이트"
      srcDoc={dashboard2Html}
      style={{
        width: '100%',
        height: '100%',
        minHeight: 0,
        flex: 1,
        border: 'none',
        display: 'block',
        background: '#070b12',
        }}
      />
    </div>
  );
}
