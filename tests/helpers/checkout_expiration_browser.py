import json
import sys
from urllib.parse import urlparse, parse_qs

from playwright.sync_api import expect, sync_playwright

BASE = sys.argv[1].rstrip('/')
KEY = 'b85bf385-ab5e-45dd-b9d8-2bab4c100001'
passed = []


def run(browser, view, outcome, *, callback=False, pending=False, polling=False):
    context = browser.new_context()
    page = context.new_page()
    page.clock.install()
    errors, requests = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    state = {'outcome': outcome}
    source = 'cart' if view in ('cart', 'callback') else 'extension'
    destination = 'cart' if view in ('cart', 'callback') else ('storage' if view == 'storage' else 'rcpc')

    def handle(route):
        url = urlparse(route.request.url)
        assert url.path == '/backend/api/v1/orders/checkout-status', url.path
        assert route.request.method == 'GET'
        assert route.request.headers['x-customer-organization-id'] == '2'
        assert parse_qs(url.query) == ({'providerOrderId': ['QA-PROVIDER-10']} if callback else {'creationKey': [KEY], 'source': [source]})
        requests.append(url.path)
        value = state['outcome']
        data = {'expired': True, 'orderNo': 'QA-EXPIRED', 'creationKey': KEY, 'source': source, 'destination': destination} if value == 'expired' else {'expired': False}
        if value == 'malformed':
            data = {'expired': True, 'orderNo': 'QA-EXPIRED'}
        route.fulfill(status=503 if value == 'error' else 200, content_type='application/json', body=json.dumps({'code': 'S000', 'data': data}))

    page.route('**/backend/api/**', handle)
    route = '/checkout/complete?view=callback&orderId=QA-PROVIDER-10&paymentKey=synthetic&amount=100' if callback else f'/checkout?view={view}&cartItemId=1'
    if pending:
        route += '&pending=1'
    page.goto(BASE + route)
    page.wait_for_function('window.qa !== undefined')
    if pending:
        page.wait_for_function('window.qa.releaseConfirm !== undefined')
        page.clock.run_for(20000)
        assert requests == [], 'Do not check expiry during in-flight confirmation'
        expect(page.get_by_role('dialog')).to_have_count(0)
        page.evaluate('window.qa.releaseConfirm()')
    page.wait_for_function("window.qa.client.getQueryCache().getAll().some(q => q.queryKey[1] === 'expiration' && q.state.fetchStatus === 'idle' && q.state.status !== 'pending')")
    assert requests
    if polling:
        expect(page.get_by_role('dialog')).to_have_count(0)
        state['outcome'] = 'expired'
        page.clock.run_for(10001)
    if state['outcome'] == 'expired':
        dialog = page.get_by_role('dialog', name='주문 만료')
        expect(dialog).to_be_visible()
        expect(dialog).to_contain_text('결제시간이 초과되어 주문이 취소되었습니다.')
        assert page.url.startswith(BASE + '/checkout')
        assert page.evaluate('Object.entries(qa.before).every(([k,v]) => sessionStorage.getItem(k) === v)')
        # Escape cannot dismiss the notice or unlock the expired page.
        page.keyboard.press('Escape')
        expect(dialog).to_be_visible()
        history_length = page.evaluate('history.length')
        dialog.get_by_role('button', name='확인', exact=True).click()
        expected_path = {'cart': '/cart', 'storage': '/mypage/storage', 'rcpc': '/mypage/rcpc'}[destination]
        expect(page).to_have_url(BASE + expected_path)
        expect(page.get_by_test_id('destination')).to_be_visible()
        assert page.evaluate('history.length') == history_length, 'Navigation must replace the expired entry'
        assert page.evaluate("['current','alias','lost'].every(name => sessionStorage.getItem(qa.keys[name]) === null)")
        assert page.evaluate("['other','foreignOrg','foreignMember','wrongSource','corrupt','stale'].every(name => sessionStorage.getItem(qa.keys[name]) === qa.before[qa.keys[name]])")
        assert page.evaluate("sessionStorage.getItem('unrelated')") == 'preserve'
    else:
        page.clock.run_for(20001)
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert page.url == BASE + route
        assert page.evaluate('Object.entries(qa.before).every(([k,v]) => sessionStorage.getItem(k) === v)')
        if not callback:
            expect(page.locator('fieldset.checkout-input-fields').first).to_have_attribute('disabled', '')
            expect(page.locator('fieldset.checkout-input-fields input').first).to_be_disabled()
            radios = page.locator('input[type=radio][name=payment]')
            if radios.count() == 0:
                radios = page.locator('.order-summary input[type=radio]')
            assert radios.count() > 0
            for radio in radios.all():
                expect(radio).to_be_disabled()
        assert len(requests) >= 2, 'Unconfirmed status must continue polling'
        page.reload()
        page.wait_for_function('window.qa !== undefined')
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert page.evaluate('Object.entries(qa.before).every(([k,v]) => sessionStorage.getItem(k) === v)')
    assert page.evaluate('qa.mutations') == (['confirm'] if callback else [])
    assert not errors, errors
    passed.append(f'{view}/{outcome}/pending={pending}/polling={polling}')
    print('PASS ' + passed[-1], flush=True)
    context.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    try:
        for view in ['cart', 'storage', 'extension']:
            for outcome in ['expired', 'unknown', 'error', 'malformed']:
                run(browser, view, outcome)
        run(browser, 'cart', 'unknown', polling=True)
        run(browser, 'callback', 'expired', callback=True)
        run(browser, 'callback', 'unknown', callback=True)
        run(browser, 'callback', 'expired', callback=True, pending=True)
        print(json.dumps({'passed': len(passed), 'scenarios': passed}, ensure_ascii=False))
    finally:
        browser.close()
