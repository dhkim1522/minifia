/** 테스트 기능은 방이 생성될 때 서버에 저장된 설정으로만 켜진다. */
export function testFeaturesEnabled(source: { testMode?: boolean } | null | undefined): boolean {
  return source?.testMode === true;
}
