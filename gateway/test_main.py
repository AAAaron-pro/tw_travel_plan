from __future__ import annotations

import asyncio
import json
import sys
from datetime import date
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from main import (  # noqa: E402
    ConcurrencyGuard,
    GatewaySettings,
    QueueFullError,
    SlidingWindowRateLimiter,
    clamp_summary,
    create_app,
    extract_rule_fields,
    find_ungrounded_numbers,
    merge_rule_fields,
    parse_cors_origins,
    validate_loopback_ollama_url,
)


def make_summary_payload() -> dict:
    return {
        "origin": "taipei_keelung",
        "destination": "penghu",
        "startDate": "2026-12-11",
        "days": 3,
        "budget": {
            "originalTotalTwd": 36500,
            "discountedTotalTwd": 31900,
            "savedTotalTwd": 4600,
            "transportTwd": 14800,
            "lodgingTwd": 12000,
            "activityAndFoodTwd": 5100,
            "isOverBudget": False,
            "perIdentitySplit": [
                {
                    "identity": "adult",
                    "count": 2,
                    "totalPerPersonTwd": 7300,
                    "appliedDiscounts": ["離島回程免營業稅"],
                },
                {
                    "identity": "senior65Plus",
                    "count": 1,
                    "totalPerPersonTwd": 5100,
                    "appliedDiscounts": ["敬老 5 折"],
                },
            ],
            "roundingRemainderTwd": 0,
        },
        "reviewWarnings": [
            {
                "severity": "amber",
                "code": "SEA_RISK",
                "dayIndex": 2,
                "message": "第 2 天浪高約 1.8 公尺已亮黃燈，備妥室內雨備。",
            }
        ],
    }


def test_loopback_and_cors_guards():
    assert validate_loopback_ollama_url("http://127.0.0.1:11434/") == "http://127.0.0.1:11434"
    assert validate_loopback_ollama_url("http://localhost:11434") == "http://localhost:11434"

    with pytest.raises(ValueError):
        validate_loopback_ollama_url("http://0.0.0.0:11434")

    with pytest.raises(ValueError):
        validate_loopback_ollama_url("https://example.com:11434")

    with pytest.raises(ValueError):
        parse_cors_origins("*")

    assert parse_cors_origins("https://demo.github.io,http://localhost:5173") == [
        "https://demo.github.io",
        "http://localhost:5173",
    ]


@pytest.mark.asyncio
async def test_parse_input_success_and_missing_fields():
    captured_requests: list[tuple[str, dict]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured_requests.append((str(request.url), body))
        ollama_content = {
            "origin": "taipei_keelung",
            "destination": "penghu",
            "startDate": None,
            "days": 3,
            "budgetPerPersonTwd": None,
            "lodgingTier": "standard",
            "roomCount": 2,
            "group": {
                "adult": 2,
                "collegeStudent": 0,
                "senior65Plus": 1,
                "child3To12": 0,
                "infantUnder3": 0,
                "disabled": 0,
                "disabledCompanion": 0,
                "offshoreResidentCount": 0,
            },
            "passes": {"seniorCardCounty": "台北市", "tpassRegion": "north"},
            "preferredTransport": ["domestic_air", "ferry"],
            "pace": None,
            "avoidRainOutdoor": True,
        }
        return httpx.Response(
            200,
            json={"message": {"role": "assistant", "content": json.dumps(ollama_content)}},
        )

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = GatewaySettings(cors_origins=["https://team.github.io"])
    app = create_app(settings=settings, http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post(
            "/api/parse-input",
            json={"text": "我們兩位大人帶一位台北長輩下個月從台北去澎湖玩三天兩夜"},
            headers={"Origin": "https://team.github.io"},
        )

    await mock_client.aclose()

    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "https://team.github.io"
    data = resp.json()
    assert data["parsed"]["origin"] == "taipei_keelung"
    assert data["parsed"]["destination"] == "penghu"
    assert data["parsed"]["days"] == 3
    assert data["missingFields"] == ["startDate", "budgetPerPersonTwd", "pace"]

    assert len(captured_requests) == 1
    target_url, sent_payload = captured_requests[0]
    assert target_url == "http://127.0.0.1:11434/api/chat"
    assert sent_payload["model"] == "qwen3.5:4b"
    assert sent_payload["format"] == "json"
    assert sent_payload["options"] == {"num_ctx": 4096}


@pytest.mark.asyncio
async def test_parse_input_rejects_over_500_chars_and_whitespace():
    called = False

    async def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200, json={"message": {"content": "{}"}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        too_long = await client.post("/api/parse-input", json={"text": "旅" * 501})
        blank = await client.post("/api/parse-input", json={"text": "   "})

    await mock_client.aclose()

    assert too_long.status_code == 422
    assert blank.status_code == 422
    assert called is False


@pytest.mark.asyncio
async def test_summarize_enforces_150_chars_and_anti_fabrication_prompt():
    captured_payload: dict = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal captured_payload
        captured_payload = json.loads(request.content.decode("utf-8"))
        # Simulate an overly verbose model output (>150 chars)
        verbose_reply = "這趟台北飛澎湖 3 天 2 夜共 3 位旅客，套用敬老 5 折與離島免稅後總計 NT$ 31,900，比原價省下 NT$ 4,600。" + ("建議攜帶防風外套並留意船班公告。" * 6)
        return httpx.Response(200, json={"message": {"content": verbose_reply}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post("/api/summarize", json=make_summary_payload())

    await mock_client.aclose()

    assert resp.status_code == 200
    body = resp.json()
    assert len(body["summary"]) <= 150
    assert body["charCount"] == len(body["summary"])
    # Cut at the last full sentence instead of mid-number
    assert body["summary"].endswith("。")
    assert "NT$ 31,900" in body["summary"]
    assert captured_payload["model"] == "qwen3.5:4b"
    assert captured_payload["options"] == {"num_ctx": 4096}
    assert captured_payload["think"] is False
    system_msg = captured_payload["messages"][0]["content"]
    assert "嚴禁捏造" in system_msg


@pytest.mark.asyncio
async def test_concurrency_guard_semaphore_and_queue_cap_3():
    first_started = asyncio.Event()
    release_first = asyncio.Event()
    call_counter = 0

    async def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal call_counter
        call_counter += 1
        current = call_counter
        if current == 1:
            first_started.set()
            await release_first.wait()
        return httpx.Response(200, json={"message": {"content": "台北飛澎湖總計 NT$ 31,900，已省 NT$ 4,600。"}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = GatewaySettings(
        cors_origins=["https://team.github.io"],
        rate_limit_requests=50,
    )
    app = create_app(settings=settings, http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        payload = make_summary_payload()
        # Request 1 enters Semaphore(1) and pauses
        task1 = asyncio.create_task(client.post("/api/summarize", json=payload))
        await first_started.wait()

        # Requests 2, 3, 4 fill the waiting queue of size 3 (total in_flight = 4)
        queued_tasks = [
            asyncio.create_task(client.post("/api/summarize", json=payload))
            for _ in range(3)
        ]
        await asyncio.sleep(0.05)

        # Request 5 must immediately receive HTTP 429 JSON with CORS header
        resp5 = await client.post(
            "/api/summarize",
            json=payload,
            headers={"Origin": "https://team.github.io"},
        )
        assert resp5.status_code == 429
        assert resp5.json()["error"] == "queue_full"
        assert resp5.json()["maxWaiting"] == 3
        assert resp5.headers.get("access-control-allow-origin") == "https://team.github.io"

        # Unblock Request 1 and confirm all 4 queued/active requests complete cleanly
        release_first.set()
        results = await asyncio.gather(task1, *queued_tasks)
        assert all(r.status_code == 200 for r in results)

    await mock_client.aclose()


@pytest.mark.asyncio
async def test_per_ip_rate_limit_and_cors_rejection():
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"content": "精簡導讀：總計 NT$ 31,900。"}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = GatewaySettings(
        cors_origins=["https://allowed.github.io"],
        rate_limit_requests=2,
        rate_limit_window_seconds=60,
    )
    app = create_app(settings=settings, http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        payload = make_summary_payload()
        r1 = await client.post(
            "/api/summarize",
            json=payload,
            headers={"Origin": "https://allowed.github.io"},
        )
        r2 = await client.post(
            "/api/summarize",
            json=payload,
            headers={"Origin": "https://allowed.github.io"},
        )
        r3 = await client.post(
            "/api/summarize",
            json=payload,
            headers={"Origin": "https://evil.example.com"},
        )

    await mock_client.aclose()

    assert r1.status_code == 200
    assert r1.headers.get("access-control-allow-origin") == "https://allowed.github.io"
    assert r2.status_code == 200
    assert r3.status_code == 429
    assert "Retry-After" in r3.headers
    assert r3.headers.get("access-control-allow-origin") is None


@pytest.mark.asyncio
async def test_ollama_timeout_returns_504():
    async def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post("/api/summarize", json=make_summary_payload())

    await mock_client.aclose()
    assert resp.status_code == 504


@pytest.mark.asyncio
@pytest.mark.parametrize("raw_county", ["", "   "])
async def test_parse_input_normalizes_empty_senior_card_county_to_none(raw_county: str):
    async def handler(_request: httpx.Request) -> httpx.Response:
        ollama_content = {
            "origin": "taipei_keelung",
            "destination": "penghu",
            "startDate": "2026-12-11",
            "days": 3,
            "budgetPerPersonTwd": 9000,
            "lodgingTier": "standard",
            "group": {"adult": 2},
            "passes": {"seniorCardCounty": raw_county, "tpassRegion": "none"},
            "preferredTransport": ["domestic_air"],
            "pace": "relaxed",
        }
        return httpx.Response(
            200,
            json={"message": {"role": "assistant", "content": json.dumps(ollama_content)}},
        )

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post("/api/parse-input", json={"text": "台北去澎湖三天兩夜"})

    await mock_client.aclose()

    assert resp.status_code == 200
    assert resp.json()["parsed"]["passes"]["seniorCardCounty"] is None


async def post_parse_input(ollama_content: object, text: str = "台北兩個大人去玩三天") -> httpx.Response:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"message": {"role": "assistant", "content": json.dumps(ollama_content)}},
        )

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post("/api/parse-input", json={"text": text})

    await mock_client.aclose()
    return resp


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("bad_fields", "dropped"),
    [
        ({"startDate": "2026-02-30"}, ["startDate"]),
        ({"destination": "kenting", "budgetPerPersonTwd": 5000.5}, ["destination", "budgetPerPersonTwd"]),
    ],
)
async def test_parse_input_drops_invalid_fields_into_missing_fields(bad_fields: dict, dropped: list[str]):
    resp = await post_parse_input(
        {"origin": "taipei_keelung", "destination": "penghu", "days": 3, **bad_fields}
    )

    assert resp.status_code == 200
    data = resp.json()
    assert data["parsed"]["origin"] == "taipei_keelung"
    assert data["parsed"]["days"] == 3
    for name in dropped:
        assert data["parsed"][name] is None
        assert name in data["missingFields"]


@pytest.mark.asyncio
async def test_parse_input_non_object_json_returns_502():
    resp = await post_parse_input(["taipei_keelung", "penghu"])

    assert resp.status_code == 502


def test_trust_proxy_headers_defaults_to_true(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("TRUST_PROXY_HEADERS", raising=False)
    assert GatewaySettings().trust_proxy_headers is True

    monkeypatch.setenv("TRUST_PROXY_HEADERS", "false")
    assert GatewaySettings().trust_proxy_headers is False


@pytest.mark.asyncio
async def test_trust_proxy_headers_honors_cf_connecting_ip_only_for_loopback_peers():
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"content": "精簡導讀：總計 NT$ 31,900。"}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = GatewaySettings(
        rate_limit_requests=1,
        rate_limit_window_seconds=60,
        trust_proxy_headers=True,
    )
    app = create_app(settings=settings, http_client=mock_client)
    payload = make_summary_payload()

    # Loopback peer (127.0.0.1) honors CF-Connecting-IP per distinct client
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 12345)),
        base_url="http://testserver",
    ) as loopback_client:
        r_ip1_first = await loopback_client.post(
            "/api/summarize",
            json=payload,
            headers={"CF-Connecting-IP": "203.0.113.10"},
        )
        r_ip1_second = await loopback_client.post(
            "/api/summarize",
            json=payload,
            headers={"CF-Connecting-IP": "203.0.113.10"},
        )
        r_ip2_first = await loopback_client.post(
            "/api/summarize",
            json=payload,
            headers={"CF-Connecting-IP": "203.0.113.20"},
        )

    # Non-loopback peer (198.51.100.50) cannot spoof CF-Connecting-IP to bypass its own limit
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("198.51.100.50", 12345)),
        base_url="http://testserver",
    ) as remote_client:
        r_remote_first = await remote_client.post(
            "/api/summarize",
            json=payload,
            headers={"CF-Connecting-IP": "203.0.113.30"},
        )
        r_remote_spoofed = await remote_client.post(
            "/api/summarize",
            json=payload,
            headers={"CF-Connecting-IP": "203.0.113.99"},
        )

    await mock_client.aclose()

    assert r_ip1_first.status_code == 200
    assert r_ip1_second.status_code == 429
    assert r_ip2_first.status_code == 200
    assert r_remote_first.status_code == 200
    assert r_remote_spoofed.status_code == 429


def test_rate_limiter_prunes_expired_ip_deques():
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
    assert limiter.check("198.51.100.1", now=0.0) == (True, 0)
    assert limiter.check("198.51.100.2", now=10.0) == (True, 0)
    assert set(limiter._hits.keys()) == {"198.51.100.1", "198.51.100.2"}

    # After 60s from first IP and 60s from second IP, expired buckets are deleted
    assert limiter.check("198.51.100.3", now=75.0) == (True, 0)
    assert list(limiter._hits.keys()) == ["198.51.100.3"]


async def post_summarize(ollama_reply: str) -> httpx.Response:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"content": ollama_reply}})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings=GatewaySettings(), http_client=mock_client)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        resp = await client.post("/api/summarize", json=make_summary_payload())

    await mock_client.aclose()
    return resp


@pytest.mark.asyncio
async def test_summarize_strips_think_block_and_rejects_invented_numbers():
    ok = await post_summarize("<think>先算 31900 / 3</think>全團 NT$ 31,900，比原價省 NT$ 4,600。")
    assert ok.status_code == 200
    assert ok.json()["summary"] == "全團 NT$ 31,900，比原價省 NT$ 4,600。"

    # NT$ 6,000 never appears in the deterministic input
    invented = await post_summarize("全團 NT$ 31,900，每人大約 NT$ 6,000。")
    assert invented.status_code == 502


def test_find_ungrounded_numbers_and_clamp_fallback():
    source = '{"discountedTotalTwd": 31900, "startDate": "2026-12-11", "days": 3}'
    assert find_ungrounded_numbers("12/11 出發玩 3 天，共 NT$ 31,900。", source) == []
    assert find_ungrounded_numbers("每人 NT$ 6,000", source) == ["6,000"]

    # No sentence end inside the limit: fall back to a hard cut with an ellipsis
    assert clamp_summary("好" * 200) == "好" * 149 + "…"


@pytest.mark.asyncio
async def test_queue_wait_deadline_turns_into_queue_full():
    guard = ConcurrencyGuard(max_concurrent=1, max_waiting=3, max_wait_seconds=0.05)

    async with guard.acquire_slot():
        with pytest.raises(QueueFullError):
            async with guard.acquire_slot():
                pass

    # The timed-out waiter released its queue spot
    assert guard.in_flight == 0


def test_python_enums_match_schema_trip_ts():
    """The gateway hand-copies the contract enums; fail as soon as schema/trip.ts changes without it."""
    import re
    import typing

    import main

    trip_ts = (Path(__file__).resolve().parent.parent / "schema" / "trip.ts").read_text(encoding="utf-8")
    ts_enums = {
        name: re.findall(r"'([^']+)'", body)
        for name, body in re.findall(r"export const (\w+)Schema = z\.enum\(\[(.*?)\]\)", trip_ts, re.DOTALL)
    }

    for name in ["OriginRegion", "RegionCode", "TransportPreference", "LodgingTier", "IdentityKey"]:
        assert list(typing.get_args(getattr(main, name))) == ts_enums[name], name

    assert set(main.ParsedIdentityCounts.model_fields) == set(ts_enums["IdentityKey"]) | {"offshoreResidentCount"}


RULE_TODAY = date(2026, 12, 6)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            "我們4個大人下個月從台北去澎湖玩3天",
            {"origin": "taipei_keelung", "destination": "penghu", "days": 3, "group": {"adult": 4}},
        ),
        (
            "兩個大人帶一個小孩從高雄出發去小琉球兩天一夜，想悠閒一點",
            {"origin": "kaohsiung", "destination": "xiaoliuqiu", "days": 2,
             "group": {"adult": 2, "child3To12": 1}, "pace": "relaxed"},
        ),
        (
            "從新竹搭飛機去金門三天兩夜，2位大人，每人預算1萬5",
            {"origin": "taoyuan_hsinchu_miaoli", "destination": "kinmen", "days": 3,
             "group": {"adult": 2}, "preferredTransport": ["domestic_air"], "budgetPerPersonTwd": 15000},
        ),
        (
            "屏東到蘭嶼，6天5夜，4個大人2個小朋友，租機車",
            {"origin": "pingtung", "destination": "orchid_island", "days": 6,
             "group": {"adult": 4, "child3To12": 2}, "preferredTransport": ["scooter"]},
        ),
        (
            "宜蘭出發去臺北一日遊，一個大人，行程排滿一點",
            {"origin": "yilan_hualien_taitung", "destination": "taipei", "days": 1,
             "group": {"adult": 1}, "pace": "packed"},
        ),
    ],
)
def test_extract_rule_fields_reads_clear_phrases(text: str, expected: dict):
    assert extract_rule_fields(text, RULE_TODAY) == expected


def test_extract_rule_fields_skips_negated_transport_and_infers_date_year():
    rules = extract_rule_fields("12月20日從台南去綠島五天，不想坐飛機，想搭船", RULE_TODAY)
    assert rules["preferredTransport"] == ["ferry"]
    assert rules["startDate"] == "2026-12-20"
    # 已經過去的月日 → 明年
    assert extract_rule_fields("3/1去澎湖", RULE_TODAY)["startDate"] == "2027-03-01"
    assert extract_rule_fields("2027年2月30日去澎湖", RULE_TODAY).get("startDate") is None


def test_extract_rule_fields_leaves_unclear_phrases_to_the_model():
    # 兩個目的地、「下個月」、沒單位的小數字、「不要太緊湊」
    rules = extract_rule_fields("下個月去澎湖再到金門，一個人預算3，不要太緊湊", RULE_TODAY)
    assert "destination" not in rules
    assert "startDate" not in rules
    assert "budgetPerPersonTwd" not in rules
    assert rules["pace"] == "relaxed"
    # 「去台南到處吃」的台南不是出發地；「3天後」不是天數
    rules = extract_rule_fields("3天後去台南到處吃", RULE_TODAY)
    assert "origin" not in rules
    assert "days" not in rules
    assert rules["destination"] == "tainan"


def test_merge_rule_fields_overrides_model_and_drops_invented_dates():
    model = {
        "origin": None,
        "destination": "green_island",
        "startDate": "2023-12-20",
        "group": {"adult": 1, "senior65Plus": 1, "child3To12": None, "infantUnder3": "0"},
        "lodgingTier": "standard",
    }
    rules = {"destination": "orchid_island", "group": {"adult": 4}}
    merged = merge_rule_fields(model, rules)
    assert merged["destination"] == "orchid_island"
    assert merged["startDate"] is None
    assert merged["group"] == {"adult": 4, "senior65Plus": 1}
    assert merged["lodgingTier"] == "standard"


@pytest.mark.asyncio
async def test_parse_input_fills_fields_the_model_missed():
    resp = await post_parse_input({"destination": "penghu", "days": 3, "group": None})

    assert resp.status_code == 200
    parsed = resp.json()["parsed"]
    # post_parse_input 的原文是「台北兩個大人去玩三天」
    assert parsed["group"]["adult"] == 2
    assert parsed["days"] == 3
    assert "group" not in resp.json()["missingFields"]


HOST_BUG_TEXT = "兩個大人帶一個國小孩子 12月20日從高雄出發去小琉球兩天 每人預算5000 想慢慢玩"


def test_extract_rule_fields_reads_child_with_school_modifier():
    assert extract_rule_fields(HOST_BUG_TEXT, RULE_TODAY)["group"] == {"adult": 2, "child3To12": 1}
    assert extract_rule_fields("一個國小生跟一個大人", RULE_TODAY)["group"] == {"adult": 1, "child3To12": 1}


@pytest.mark.asyncio
async def test_parse_input_drops_identities_and_rain_flag_not_in_text():
    # 主機實測：模型把「國小孩子」多算一位大學生，沒提到下雨也填 false
    resp = await post_parse_input(
        {"group": {"adult": 2, "collegeStudent": 1, "child3To12": 1}, "avoidRainOutdoor": False},
        text=HOST_BUG_TEXT,
    )

    assert resp.status_code == 200
    parsed = resp.json()["parsed"]
    assert parsed["group"]["adult"] == 2
    assert parsed["group"]["child3To12"] == 1
    assert parsed["group"]["collegeStudent"] == 0
    assert parsed["avoidRainOutdoor"] is None

    # 原文有提到的身分照收
    resp = await post_parse_input(
        {"group": {"adult": 2, "senior65Plus": 1}, "avoidRainOutdoor": True},
        text="兩個大人帶一位長輩去澎湖，下雨想待室內",
    )
    parsed = resp.json()["parsed"]
    assert parsed["group"]["senior65Plus"] == 1
    assert parsed["avoidRainOutdoor"] is True
