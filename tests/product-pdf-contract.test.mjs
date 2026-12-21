import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { withSourceModules } from './helpers/withSourceModules.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('[source contract] U15/U16 실제 상품 필터는 PDF 문구와 선택 태그 규칙을 따른다', async () => {
  const [list, filters, fallback, fallbackDetail] = await Promise.all([
    readFile(new URL('../src/routes/commerce/ProductListView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/-components/ProductCatalogFilterControls.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/-components/ProductListFilterControls.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/-components/ProductFiltersView.tsx', import.meta.url), 'utf8'),
  ])

  assert.match(list, /<TranslatedText id="product\.comingSoon" \/>/)
  assert.match(await readFile(new URL('../src/i18n/translation-overrides.ts', import.meta.url), 'utf8'), /"key":"product\.comingSoon"[^\n]+"ko":"새로운 상품이 등록될 예정입니다\."/)
  assert.doesNotMatch(list, /조건에 맞는 상품이 없습니다\./)
  assert.match(filters, /categoryCode === 'network' \? '회선'/)
  assert.match(filters, /group\.options\.filter\(option => selectedOptions\.includes\(option\.id\)\)/)
  assert.match(filters, /selectedOptions\.filter\(id => !group\.options\.some\(option => option\.id === id\)\)/)
  assert.match(fallback, /강림3서버실/)
  assert.doesNotMatch(fallback, /강림2서버실/)
  assert.match(fallback, /KT일반\/공용회선/)
  assert.match(fallback, /VPN\/와이어가드/)
  assert.match(fallback, /purpose', label: '게임'/)
  assert.match(fallbackDetail, /id: 'os', label: 'Windows'/)
  assert.match(fallbackDetail, /label: '일반 사양', min: 30000, max: 70000/)
  assert.match(fallbackDetail, /label: '고사양', min: 80000, max: 150000/)
  assert.match(fallbackDetail, /const selectedMinPercent = selectedMinAmount === undefined \? 0 : percentFromAmount\(selectedMinAmount\)/)
  assert.match(fallbackDetail, /const selectedMaxPercent = selectedMaxAmount === undefined \? 100 : percentFromAmount\(selectedMaxAmount\)/)
})

test('[source contract] U17 장바구니 확인 팝업은 저장 완료 후 PDF 구성으로 열린다', async () => {
  const [list, detail, addToCart] = await Promise.all([
    readFile(new URL('../src/routes/commerce/ProductListView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/ProductDetailView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/-components/hooks/useAddToCart.ts', import.meta.url), 'utf8'),
  ])

  for (const source of [list, detail]) {
    assert.match(source, /cartAddition\.isSuccess \|\| cartAddition\.isError/)
  }
  assert.match(list, /titleTranslationKey=\{cartAddition\.isError \? 'cart\.addFailureTitle' : 'cart\.addSuccessTitle'\}/)
  assert.match(list, /<TranslatedText id="cart\.addedPrompt" \/>/)
  assert.match(list, /closeTranslationKey="cart\.continueShopping"/)
  assert.match(list, /confirmTranslationKey="cart\.goToCart"/)
  assert.match(detail, /titleTranslationKey=\{cartAddition\.isError \? 'cart\.addFailureTitle' : 'cart\.addSuccessTitle'\}/)
  assert.match(detail, /상품을 장바구니에 담았습니다\.<br \/>장바구니로 이동하시겠습니까\?/)
  assert.match(detail, /closeTranslationKey="cart\.continueShopping"/)
  assert.match(detail, /confirmTranslationKey="cart\.goToCart"/)
  assert.match(addToCart, /isError: mutation\.isError/)
})

test('[source contract] U18 후기 목록은 PDF 필드만 표시하고 4건 이상일 때만 페이지를 나눈다', async () => {
  const reviews = await readFile(new URL('../src/routes/commerce/-components/ProductReviewSection.tsx', import.meta.url), 'utf8')

  assert.match(reviews, /reviewPageCount > 1 \? <Pagination/)
  assert.doesNotMatch(reviews, />수정됨</)
})

test('[source contract] U22/U23 완료 화면은 PDF 밖 장식과 결제 결과 우회 링크를 표시하지 않는다', async () => {
  const [complete, payment, styles] = await Promise.all([
    readFile(new URL('../src/routes/commerce/-components/CheckoutCompletePresentation.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/routes/commerce/CheckoutCompleteView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles/commerce.css', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(complete, /complete-check|>✓</)
  assert.doesNotMatch(complete, />결제 상태 확인</)
  assert.match(payment, /refetchInterval: query => query\.state\.data/)
  assert.match(styles, /\.complete-page--api \.commerce-page \{[^}]*height: auto;[^}]*\}/)
  assert.doesNotMatch(styles, /\.complete-page--api \.commerce-page \{[^}]*min-height:/)
})


test('monthly price presets render both slider bounds from the selected amounts', async () => withSourceModules(async load => {
  const { ProductFilter } = await load('/src/routes/commerce/-components/ProductFiltersView.tsx')
  for (const [amounts, expected] of [
    [['30000', '70000'], [0, 34.285714285714285]],
    [['80000', '150000'], [42.85714285714286, 65]],
    [['160000', '500000'], [66, 100]],
    [[], [0, 100]],
  ]) {
    const html = renderToStaticMarkup(createElement(ProductFilter, { detailSelections: { 'monthly-fee': amounts } }))
    const actual = [Number(html.match(/--range-min-percent:([0-9.]+)%/)?.[1]), Number(html.match(/--range-max-percent:([0-9.]+)%/)?.[1])]
    actual.forEach((value, index) => assert(Math.abs(value - expected[index]) < 1e-9, `${amounts}: ${actual} differs from ${expected}`))
  }
}))
