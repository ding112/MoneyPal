#!/usr/bin/env python3
"""MoneyPal 的私有、单请求 Beancount JSON bridge。stdout 永远只有一个 envelope。"""
import glob, hashlib, io, json, os, re, sys
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, localcontext
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path, PurePosixPath, PureWindowsPath

PROTOCOL_VERSION = 1

class BridgeFailure(ValueError):
    def __init__(self, code, diagnostics=None):
        super().__init__(code)
        self.code = code
        self.diagnostics = diagnostics

def decimal(value):
    value = Decimal(value)
    if not value: return "0"
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text

def amount(number, currency): return {"commodity": currency, "quantity": decimal(number)}
def applied(payload): return {"begin": payload.get("begin"), "end": payload.get("end")}
def in_range(value, payload): return (not payload.get("begin") or value >= payload["begin"]) and (not payload.get("end") or value < payload["end"])
def sums(items):
    total = defaultdict(Decimal)
    for number, currency in items: total[currency] += number
    return [amount(total[k], k) for k in sorted(total) if total[k] != 0]

def sum_amount_rows(rows):
    return sums((Decimal(item["quantity"]), item["commodity"]) for row in rows for item in row["amounts"])

def ledger_path(root):
    """预检布局并按加载顺序返回 main.beancount 与完整 include 图的实际文件列表。"""
    declared_root = Path(root)
    if declared_root.is_symlink() or not declared_root.is_dir(): raise ValueError("invalid_ledger_layout")
    root = declared_root.resolve()
    main = declared_root / "main.beancount"
    accounts = declared_root / "accounts.beancount"
    transactions = declared_root / "transactions"
    if not main.is_file() or not accounts.is_file() or not transactions.is_dir(): raise ValueError("invalid_ledger_layout")
    if not any(re.fullmatch(r"\d{4}\.beancount", child.name) and child.is_file() for child in transactions.iterdir()): raise ValueError("invalid_ledger_layout")
    main_text = main.read_text(encoding="utf8")
    required_includes = {"accounts.beancount", "transactions/*.beancount"}
    included = {match.group(1) for match in re.finditer(r'^\s*include\s+["\']([^"\']+)["\']\s*$', main_text, re.MULTILINE)}
    if not required_includes.issubset(included): raise ValueError("invalid_ledger_layout")
    visited = []
    seen = set()
    def scan(file):
        actual = file.resolve()
        if actual in seen: return
        if root not in actual.parents and actual != root: raise ValueError("invalid_ledger_layout")
        if not actual.is_file(): raise ValueError("invalid_ledger_layout")
        seen.add(actual)
        visited.append(actual)
        for line in actual.read_text(encoding="utf8").splitlines():
            stripped = line.strip()
            if re.match(r"^(plugin|pythonpath)\b", stripped): raise ValueError("invalid_ledger_layout")
            match = re.match(r'^include\s+["\']([^"\']+)["\']\s*$', stripped)
            if match:
                include = match.group(1)
                windows = PureWindowsPath(include)
                posix = PurePosixPath(include)
                if (os.path.isabs(include) or windows.is_absolute() or windows.drive
                    or ".." in windows.parts or ".." in posix.parts): raise ValueError("invalid_ledger_layout")
                matches = glob.glob(str(actual.parent / include))
                if not matches: raise ValueError("invalid_ledger_layout")
                for child in matches: scan(Path(child))
    scan(main)
    return str(main), visited

def load(root):
    main, loaded_files = ledger_path(root)
    from beancount import loader
    from beancount.ops import validation
    # 只读操作不能在正式账本旁创建 pickle cache。
    loader.initialize(False)
    entries, errors, options_map = loader.load_file(main, extra_validations=validation.HARDCORE_VALIDATIONS)
    if errors: raise BridgeFailure("journal_invalid", validation_diagnostics(errors, Path(root).resolve()))
    return entries, options_map, loaded_files

def validation_diagnostics(errors, root):
    diagnostics = []
    for error in errors:
        source = getattr(error, "source", None)
        filename = source.get("filename") if isinstance(source, dict) else None
        lineno = source.get("lineno") if isinstance(source, dict) else None
        relative = None
        if isinstance(filename, str):
            try:
                relative = str(Path(filename).resolve().relative_to(root))
            except ValueError:
                relative = None
        diagnostics.append({
            "severity": "error",
            "location": {"file": relative, "line": lineno if isinstance(lineno, int) and lineno > 0 else None},
            "message": "账本存在 Beancount 语法或会计校验错误。",
            "action": "请根据位置修复该指令后重新验证。",
        })
    return diagnostics

def account_match(account, requested): return not requested or account == requested or account.startswith(requested + ":")
def exposed(key): return key not in {"filename", "lineno"} and not str(key).startswith("__")
def metadata(value):
    if not isinstance(value, dict): return {}
    return {str(key): metadata_value(item) for key, item in sorted(value.items(), key=lambda item: str(item[0])) if exposed(key)}
def metadata_value(value):
    if isinstance(value, Decimal): return decimal(value)
    if isinstance(value, (date,)): return value.isoformat()
    if value is None or isinstance(value, (str, bool)): return value
    if isinstance(value, (list, tuple)): return [metadata_value(item) for item in value]
    if isinstance(value, dict): return metadata(value)
    if hasattr(value, "number") and hasattr(value, "currency"): return amount(value.number, value.currency)
    return str(value)
def cost(value):
    if value is None: return None
    return {"currency": value.currency, "number": decimal(value.number), "date": value.date.isoformat() if value.date else None, "label": value.label}
def posting(entry):
    return {"account": entry.account, "units": amount(entry.units.number, entry.units.currency), "cost": cost(entry.cost), "price": amount(entry.price.number, entry.price.currency) if entry.price else None, "flag": entry.flag, "metadata": metadata(entry.meta)}
def register_transaction(entry):
    return {"date": entry.date.isoformat(), "flag": entry.flag, "payee": entry.payee, "narration": entry.narration, "tags": sorted(entry.tags), "links": sorted(entry.links), "metadata": metadata(entry.meta), "postings": [posting(p) for p in entry.postings]}

def entries_to_transactions(entries, payload):
    from beancount.core.data import Transaction
    result = []
    for entry in entries:
        if not isinstance(entry, Transaction) or not in_range(entry.date.isoformat(), payload): continue
        if payload.get("account") and not any(account_match(p.account, payload["account"]) for p in entry.postings): continue
        if payload.get("text") and payload["text"] not in (entry.payee or "") and payload["text"] not in entry.narration: continue
        result.append(register_transaction(entry))
    return result

def balances(entries, payload, roots=None, sign=1):
    # 余额只消费 account/begin/end；账户筛选把行限制为精确账户及其子账户。
    scoped = {key: value for key, value in payload.items() if key != "text"}
    requested = payload.get("account")
    values = defaultdict(lambda: defaultdict(Decimal))
    for transaction in entries_to_transactions(entries, scoped):
        for posting in transaction["postings"]:
            if roots and posting["account"].split(":", 1)[0] not in roots: continue
            if requested and not account_match(posting["account"], requested): continue
            values[posting["account"]][posting["units"]["commodity"]] += Decimal(posting["units"]["quantity"]) * sign
    accounts = [{"account": name, "amounts": [amount(value, commodity) for commodity, value in sorted(row.items()) if value]} for name, row in sorted(values.items())]
    accounts = [row for row in accounts if row["amounts"]]
    return accounts, sum_amount_rows(accounts)

def balance_boundary(value):
    # 报表日期边界由宿主在调用前校验为绝对日期；直接调用 bridge 时把解析失败
    # 净化为受控错误，而不是落到 internal_error。
    if not value: return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise BridgeFailure("invalid_request")

def report_section(account_balances, root, sign):
    # 资产负债表分区：按固定根账户分类，根外账户与零额账户行一律不出现。
    rows = []
    for account_name in sorted(account_balances):
        if account_name.split(":", 1)[0] != root: continue
        inventory = account_balances[account_name]
        if inventory.is_empty(): continue
        totals = defaultdict(Decimal)
        for position in inventory.get_positions():
            totals[position.units.currency] += position.units.number * sign
        amounts = [amount(value, currency) for currency, value in sorted(totals.items()) if value]
        if amounts: rows.append({"account": account_name, "amounts": amounts})
    return rows, sum_amount_rows(rows)

def balance_sheet_response(entries, options_map, payload):
    # 期末资产负债表：在 [begin, end) 摘要之上执行 Beancount 的 OPEN ON begin（期初）
    # 、CLOSE ON end（结账并清转换）与 CLEAR（损益转入权益）转换，再取 end 前的
    # 各账户余额。报表是截至 end 的累计余额，而不是期间变动；Assets 保持原符号，
    # Liabilities 与 Equity 取反以 normal-balance-positive 展示。
    from beancount.ops import summarize
    from beancount.parser import options as bean_options
    account_types = bean_options.get_account_types(options_map)
    conversion_currency = options_map.get("conversion_currency") or None
    previous_earnings, opening_account, previous_conversions = bean_options.get_previous_accounts(options_map)
    current_earnings, current_conversions = bean_options.get_current_accounts(options_map)
    begin = balance_boundary(payload.get("begin"))
    end = balance_boundary(payload.get("end"))
    if begin is not None:  # OPEN ON begin
        entries, _ = summarize.open(entries, begin, account_types, conversion_currency, previous_earnings, opening_account, previous_conversions)
    if end is not None:    # CLOSE ON end + CLEAR
        entries, _ = summarize.close(entries, end, conversion_currency, current_conversions)
        entries, _ = summarize.clear(entries, end, account_types, current_earnings)
    balances, _ = summarize.balance_by_account(entries, end)
    assets, asset_total = report_section(balances, account_types.assets, 1)
    liabilities, liability_total = report_section(balances, account_types.liabilities, -1)
    equity, equity_total = report_section(balances, account_types.equity, -1)
    return {
        "range": applied(payload),
        "assets": {"accounts": assets, "totals": asset_total},
        "liabilities": {"accounts": liabilities, "totals": liability_total},
        "equity": {"accounts": equity, "totals": equity_total},
        "totals": {"assets": asset_total, "liabilitiesAndEquity": sums((Decimal(item["quantity"]), item["commodity"]) for item in liability_total + equity_total)},
    }

REFUND_MARKER = "moneypal-refund"
REFUND_ALLOCATION = "moneypal-refund-allocation"
REFUND_LINK_PREFIX = "moneypal-refund-"

def transaction_id(transaction):
    content = json.dumps(transaction, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(content.encode("utf8")).hexdigest()

def expense_units(entry, expense_root):
    return [(p.account, p.units.number, p.units.currency) for p in entry.postings
            if account_match(p.account, expense_root) and p.units.number]

def refund_link(entry):
    links = [link for link in entry.links if link.startswith(REFUND_LINK_PREFIX) and link != REFUND_LINK_PREFIX]
    return links[0] if len(links) == 1 else None

def refund_amounts(expenses):
    return {row["commodity"]: Decimal(row["quantity"])
            for row in sums((number.copy_negate(), currency) for _, number, currency in expenses if number < 0)}

def refund_accounts(purchase_expenses):
    accounts_by_commodity = defaultdict(set)
    for account, number, commodity in purchase_expenses:
        if number > 0:
            accounts_by_commodity[commodity].add(account)
    return accounts_by_commodity

def refund_allocation(refund, expenses, purchase_expenses):
    refunded = refund_amounts(expenses)
    accounts_by_commodity = refund_accounts(purchase_expenses)
    if not refunded or any(number > 0 for _, number, _ in expenses):
        return None
    explicit = refund.meta.get(REFUND_ALLOCATION)
    if explicit is None:
        if any(len(accounts_by_commodity[commodity]) != 1 for commodity in refunded):
            return None
        return [(next(iter(accounts_by_commodity[commodity])), quantity.copy_negate(), commodity)
                for commodity, quantity in refunded.items()]

    if not isinstance(explicit, str):
        return None
    try:
        rows = json.loads(explicit)
    except (ValueError, RecursionError):
        return None
    return validate_refund_allocation(refunded, accounts_by_commodity, rows)

def validate_refund_allocation(refunded, accounts_by_commodity, rows):
    if not isinstance(rows, list) or not rows:
        return None
    remaining = refunded.copy()
    result = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"account", "commodity", "quantity"}:
            return None
        account, commodity, quantity = row["account"], row["commodity"], row["quantity"]
        if not all(isinstance(value, str) for value in (account, commodity, quantity)):
            return None
        pair = account, commodity
        if (pair in seen or account not in accounts_by_commodity[commodity]
            or commodity not in remaining or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", quantity)):
            return None
        number = Decimal(quantity)
        if number <= 0 or number > remaining[commodity]:
            return None
        remaining[commodity] -= number
        seen.add(pair)
        result.append((account, number.copy_negate(), commodity))
    return result if not any(remaining.values()) else None

def spend_account_rows(expenses):
    amounts_by_account = defaultdict(list)
    for account, number, commodity in expenses:
        amounts_by_account[account].append((number, commodity))
    rows = [{"account": account, "amounts": sums(amounts)}
            for account, amounts in sorted(amounts_by_account.items())]
    return [row for row in rows if row["amounts"]]

TRANSACTION_PAGE_SIZE = 50

def transaction_page_search(search):
    if not search:
        return None, None
    # 与页面的无年份月日搜索一致；允许 2 月 29 日，以匹配跨年的闰日。
    digits = re.fullmatch(r"\s*([0-9]{1,2})\s*月\s*([0-9]{1,2})\s*日\s*", search)
    month_day = None
    if digits:
        month, day = map(int, digits.groups())
        if 1 <= month <= 12 and 1 <= day <= monthrange(2024, month)[1]:
            month_day = (month, day)
    return search.lower(), month_day

def transaction_page_amounts(totals, keep_zero=False):
    # 保留相加后的最大小数位，与资金明细既有 DTO 一致。
    amounts = [{"commodity": unit, "quantity": format(value, "f")}
               for unit, value in sorted(totals.items()) if value]
    if keep_zero:
        amounts.extend(amount(value, unit) for unit, value in totals.items() if not value)
    return amounts

def transaction_page_row(entry, types):
    funding = dict.fromkeys(p.account for p in entry.postings
                            if p.account.split(":", 1)[0] in (types.assets, types.liabilities))
    nonzero = [p for p in entry.postings if p.units.number]
    income, expenses = defaultdict(Decimal), defaultdict(Decimal)
    by_expense = defaultdict(lambda: defaultdict(Decimal))
    for p in nonzero:
        root = p.account.split(":", 1)[0]
        # 以流水 DTO 的原币精度计算（先去除原始分录的尾随零）。
        if root == types.income:
            income[p.units.currency] -= Decimal(decimal(p.units.number))
        elif root == types.expenses:
            by_expense[p.account][p.units.currency] += Decimal(decimal(p.units.number))
    # 互相抵消的分录不构成一笔实际的分类支出。
    by_expense = {account: {unit: value for unit, value in values.items() if value}
                  for account, values in by_expense.items()}
    by_expense = {account: values for account, values in by_expense.items() if values}
    income = {unit: value for unit, value in income.items() if value}
    for values in by_expense.values():
        for unit, value in values.items():
            expenses[unit] += value
    has_spend = bool(by_expense)
    if income and has_spend:
        kind = "other"
    elif income:
        kind = "income"
    elif has_spend:
        is_refund = (entry.meta.get(REFUND_MARKER) is True
                     and all(value < 0 for values in by_expense.values() for value in values.values()))
        kind = "refund" if is_refund else "expense"
    else:
        incoming = {p.account for p in nonzero if p.units.number > 0}
        outgoing = {p.account for p in nonzero if p.units.number < 0}
        transfer = (all(p.account in funding for p in nonzero) and incoming and outgoing
                    and len(incoming | outgoing) > 1)
        kind = "transfer" if transfer else "other"
    return kind, funding, income, {unit: value for unit, value in expenses.items() if value}, by_expense

def transaction_page_match(entry, row, postings, payload, needle, month_day):
    kind, _, _, _, by_expense = row
    commodity = payload.get("commodity")
    if commodity and not any(p.units.currency == commodity for p in postings):
        return False
    if payload.get("kind") and payload["kind"] != kind:
        return False
    if needle:
        fields = (entry.date.isoformat(), entry.payee or "", entry.narration,
                  *(p.account for p in entry.postings))
        if month_day != (entry.date.month, entry.date.day) and not any(needle in field.lower() for field in fields):
            return False
    expense = payload.get("expenseAccount")
    return not expense or (expense in by_expense and (not commodity or commodity in by_expense[expense]))

def transactions_page_response(entries, options_map, payload):
    """在序列化前筛选和切页；区间汇总不受筛选影响，日小计以匹配交易为准。"""
    from beancount.core.data import Transaction
    from beancount.parser import options as bean_options
    begin, end = balance_boundary(payload.get("begin")), balance_boundary(payload.get("end"))
    if begin is None or end is None or begin >= end:
        raise BridgeFailure("invalid_request")
    comparison = payload.get("comparison")
    previous_begin = balance_boundary(comparison["begin"]) if comparison else begin
    previous_end = balance_boundary(comparison["end"]) if comparison else begin
    dated = [entry for entry in entries if isinstance(entry, Transaction)
             and (begin <= entry.date < end or comparison and previous_begin <= entry.date <= previous_end)]
    types = bean_options.get_account_types(options_map)
    needle, month_day = transaction_page_search(payload.get("search"))
    account = payload.get("account")
    # 与旧十进制整数聚合等价：保证指数、原币精度与累加进位都足够，不做隐式舍入。
    integer_places, fraction_places, count = 0, 0, 0
    for entry in dated:
        for p in entry.postings:
            number = p.units.number
            integer_places = max(integer_places, number.adjusted() + 1)
            fraction_places = max(fraction_places, -number.as_tuple().exponent)
            count += 1
    with localcontext() as context:
        context.prec = max(28, integer_places + fraction_places + len(str(count)) + 1)
        return summarize_transaction_page(dated, begin, payload, types, account, needle, month_day)

def summarize_transaction_page(entries, begin, payload, account_types, account, needle, month_day):
    income, expenses, previous_expenses = defaultdict(Decimal), defaultdict(Decimal), defaultdict(Decimal)
    categories = defaultdict(lambda: defaultdict(Decimal))
    daily = defaultdict(lambda: (defaultdict(Decimal), defaultdict(Decimal)))
    commodities, commodity_options, accounts = set(), set(), set()
    matched = []

    for entry in entries:
        row = transaction_page_row(entry, account_types)
        kind, funding, entry_income, entry_expenses, entry_categories = row
        if entry.date < begin:
            for unit, value in entry_expenses.items():
                previous_expenses[unit] += value
            continue
        accounts.update(funding)
        commodities.update(p.units.currency for p in entry.postings)
        for unit, value in entry_income.items():
            income[unit] += value
        for unit, value in entry_expenses.items():
            expenses[unit] += value
        for category, values in entry_categories.items():
            for unit, value in values.items():
                categories[category][unit] += value
        postings = [p for p in entry.postings if not account or p.account == account]
        commodity_options.update(p.units.currency for p in postings)
        if (account and not postings) or not transaction_page_match(entry, row, postings, payload, needle, month_day):
            continue
        matched.append((entry, row))
        daily_income, daily_expenses = daily[entry.date]
        for unit, value in entry_income.items():
            daily_income[unit] += value
        for unit, value in entry_expenses.items():
            daily_expenses[unit] += value

    # Python 的稳定排序保留同日交易的加载顺序。
    matched.sort(key=lambda item: item[0].date, reverse=True)
    start = (int(payload.get("page", 1)) - 1) * TRANSACTION_PAGE_SIZE
    visible = matched[start:start + TRANSACTION_PAGE_SIZE]
    net = {unit: (income.get(unit) or 0) - (expenses.get(unit) or 0) for unit in income.keys() | expenses.keys()}
    summary = {
        "income": transaction_page_amounts(income), "expenses": transaction_page_amounts(expenses),
        "net": transaction_page_amounts(net),
        "commodities": sorted(commodities | {unit for unit, value in previous_expenses.items() if value}),
        "categories": [{"account": category, "amounts": transaction_page_amounts(values, keep_zero=True)}
                       for category, values in categories.items()],
    }
    if comparison := payload.get("comparison"):
        summary["comparison"] = {**comparison, "expenses": transaction_page_amounts(previous_expenses)}
    return {
        "transactions": [register_transaction(entry) for entry, _ in visible],
        "hasMore": len(matched) > start + TRANSACTION_PAGE_SIZE,
        "commodityOptions": sorted(commodity_options), "accountOptions": sorted(accounts),
        "matchedCount": len(matched), "summary": summary,
        "daily": {date.isoformat(): {"income": transaction_page_amounts(daily[date][0]),
                                    "expenses": transaction_page_amounts(daily[date][1])}
                  for date in dict.fromkeys(entry.date for entry, _ in visible)},
        "rows": [{"kind": kind, "income": transaction_page_amounts(row_income),
                  "expenses": transaction_page_amounts(row_expenses), "funding": list(funding),
                  "categories": list(by_expense)}
                 for _, (kind, funding, row_income, row_expenses, by_expense) in visible],
    }

def monthly_spend_response(entries, options_map, payload):
    as_of, cutoff = spend_cutoff(payload)
    detail = payload.get("detail")
    summary = "summary" in payload
    pending_page = payload.get("pendingRefundPage")
    if (summary and (payload["summary"] is not True or detail is not None or "pendingRefundPage" in payload)
            or "pendingRefundPage" in payload and (type(pending_page) is not int or pending_page < 1 or detail is not None)):
        raise BridgeFailure("invalid_request")
    if detail is not None:
        if (not isinstance(detail, dict)
                or not all(isinstance(detail.get(key), str) and detail[key] for key in ("account", "commodity"))):
            raise BridgeFailure("invalid_request")
        if "page" in detail and (type(detail["page"]) is not int or detail["page"] < 1):
            raise BridgeFailure("invalid_request")
    month = payload.get("month", as_of[:7])
    if not isinstance(month, str) or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", month) or month > as_of[:7]:
        raise BridgeFailure("invalid_request")
    begin = balance_boundary(month + "-01")
    end = min(cutoff, date(begin.year, begin.month, monthrange(begin.year, begin.month)[1]))
    if "periodEnd" in payload:
        period_end = payload["periodEnd"]
        if not isinstance(period_end, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", period_end):
            raise BridgeFailure("invalid_request")
        period_end = balance_boundary(period_end)
        if not begin <= period_end <= end:
            raise BridgeFailure("invalid_request")
        end = period_end

    transactions = spend_transactions(entries, options_map, cutoff)
    with localcontext() as context:
        context.prec = spend_precision(transactions)
        if pending_page is not None:
            return pending_refund_page(transactions, begin, end, pending_page)
        return summarize_monthly_spend(transactions, month, begin, end, as_of, detail, summary=summary)

def spend_cutoff(payload):
    as_of = payload.get("asOf")
    if not isinstance(as_of, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", as_of):
        raise BridgeFailure("invalid_request")
    return as_of, balance_boundary(as_of)

def spend_transactions(entries, options_map, cutoff):
    from beancount.core.data import Transaction
    from beancount.parser import options as bean_options
    expense_root = bean_options.get_account_types(options_map).expenses
    return [(entry, expense_units(entry, expense_root)) for entry in entries
            if isinstance(entry, Transaction) and entry.date <= cutoff]

def spend_precision(transactions, extra_allocation_length=0):
    # 账本金额可能超过 Decimal 的默认精度。按原币整数位、小数位与累加次数设置本次精度。
    quantities = [number for _, expenses in transactions for _, number, _ in expenses]
    integer_places = max((number.adjusted() + 1 for number in quantities), default=0)
    fraction_places = max((-number.as_tuple().exponent for number in quantities), default=0)
    # 显式分配的十进制可能比退款分录的小数位长。
    allocation_length = max((len(value) for entry, _ in transactions
                             if isinstance(value := entry.meta.get(REFUND_ALLOCATION), str)), default=0)
    fraction_places = max(fraction_places, allocation_length, extra_allocation_length)
    return max(28, max(integer_places, 0) + max(fraction_places, 0) + len(str(len(quantities))) + 1)

def purchase_capacity(expenses):
    remaining = defaultdict(Decimal)
    for account, number, commodity in expenses:
        remaining[account, commodity] += number
    return remaining

def allocation_fits(allocation, capacity):
    return all(number.copy_negate() <= capacity.get((account, commodity), 0)
               for account, number, commodity in allocation)

def linked_refunds(transactions):
    originals = defaultdict(list)
    for entry, expenses in transactions:
        link = refund_link(entry)
        if link and entry.meta.get(REFUND_MARKER) is not True:
            originals[link].append((entry, expenses))

    accepted = {}
    remaining_by_link = {}
    for entry, expenses in transactions:
        if entry.meta.get(REFUND_MARKER) is not True:
            continue
        link = refund_link(entry)
        matches = originals.get(link, [])
        if len(matches) != 1 or matches[0][0].date > entry.date:
            continue
        purchase, purchase_expenses = matches[0]
        allocation = refund_allocation(entry, expenses, purchase_expenses)
        if allocation is None:
            continue
        if link not in remaining_by_link:
            remaining_by_link[link] = purchase_capacity(purchase_expenses)
        capacity = remaining_by_link[link]
        if allocation_fits(allocation, capacity):
            for account, number, commodity in allocation:
                capacity[account, commodity] += number
            accepted[id(entry)] = (purchase, allocation)
    return accepted, remaining_by_link, originals

def pending_refund_row(entry, expenses):
    transaction = register_transaction(entry)
    return {"transactionId": transaction_id(transaction), "transaction": transaction,
            "amounts": [amount(number, commodity) for commodity, number in refund_amounts(expenses).items()]}

def pending_refund_page(transactions, begin, end, page):
    accepted, _, _ = linked_refunds(transactions)
    start = (page - 1) * TRANSACTION_PAGE_SIZE
    matched_count = 0
    pending = []
    for entry, expenses in transactions:
        if entry.meta.get(REFUND_MARKER) is not True or id(entry) in accepted or not begin <= entry.date <= end:
            continue
        if start <= matched_count < start + TRANSACTION_PAGE_SIZE:
            pending.append(pending_refund_row(entry, expenses))
        matched_count += 1
    return {"pendingRefunds": pending, "matchedCount": matched_count}

def summarize_monthly_spend(transactions, month, begin, end, as_of, detail, *, summary=False):
    accepted, _, _ = linked_refunds(transactions)
    months = {as_of[:7], month}
    contributions = []
    totals_source = []
    pending = []
    pending_count = 0
    pending_amounts = defaultdict(Decimal)
    account_totals = defaultdict(lambda: defaultdict(Decimal))
    category_transactions = []
    for entry, expenses in transactions:
        attributed_date = entry.date
        if entry.meta.get(REFUND_MARKER) is True:
            purchase, allocation = accepted.get(id(entry), (None, None))
            if allocation is None:
                months.add(entry.date.isoformat()[:7])
                if detail is None and begin <= entry.date <= end:
                    if summary:
                        pending_count += 1
                        for commodity, number in refund_amounts(expenses).items():
                            pending_amounts[commodity] += number
                    else:
                        pending.append(pending_refund_row(entry, expenses))
                continue
            attributed_date = purchase.date
            expenses = allocation
        if not expenses:
            continue
        months.add(attributed_date.isoformat()[:7])
        if begin <= attributed_date <= end:
            if summary:
                # 类目明细只展示同一笔交易内净额非零的类目和币种。跨笔抵消则保留入口。
                by_transaction = defaultdict(Decimal)
                for account, number, commodity in expenses:
                    by_transaction[account, commodity] += number
                for (account, commodity), number in by_transaction.items():
                    if number:
                        account_totals[account][commodity] += number
                continue
            totals_source.extend(expenses)
            if detail is None:
                transaction = register_transaction(entry)
                contributions.append({"transactionId": transaction_id(transaction), "date": transaction["date"],
                                      "attributedDate": attributed_date.isoformat(), "accounts": spend_account_rows(expenses)})
            else:
                quantity = sum((number for account, number, currency in expenses
                                if account == detail["account"] and currency == detail["commodity"]), Decimal(0))
                if quantity:
                    category_transactions.append((entry, attributed_date, quantity))
    accounts = ([{"account": account, "amounts": [amount(number, commodity) for commodity, number in sorted(totals.items())]}
                 for account, totals in sorted(account_totals.items())]
                if summary else spend_account_rows(totals_source))
    result = {"month": month, "asOf": as_of, "begin": begin.isoformat(), "end": end.isoformat(),
              "months": sorted(months, reverse=True), "accounts": accounts, "totals": sum_amount_rows(accounts)}
    if summary:
        return {**result, "pendingRefundCount": pending_count, "pendingRefundAmounts": [amount(number, commodity) for commodity, number in sorted(pending_amounts.items())]}
    result.update({"pendingRefunds": pending, "entries": contributions})
    if detail is not None:
        category_transactions.sort(key=lambda row: row[0].date, reverse=True)
        if "page" in detail:
            result["detailMatchedCount"] = len(category_transactions)
            start = (detail["page"] - 1) * TRANSACTION_PAGE_SIZE
            category_transactions = category_transactions[start:start + TRANSACTION_PAGE_SIZE]
        result["detail"] = [{"transaction": register_transaction(entry), "attributedDate": attributed.isoformat(),
                             "amount": amount(quantity, detail["commodity"])}
                            for entry, attributed, quantity in category_transactions]
    return result

def refund_reference_valid(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None

def refund_preview(entries, options_map, loaded_files, payload):
    """返回公开预览，以及仅可在可信写入侧使用的两个 Beancount 指令。"""
    from beancount.core.data import Transaction
    as_of, cutoff = spend_cutoff(payload)
    refund_id = payload.get("refundId")
    purchase_id = payload.get("purchaseId")
    requested = payload.get("allocations")
    if (not refund_reference_valid(refund_id)
        or (purchase_id is not None and not refund_reference_valid(purchase_id))
        or (requested is not None and (purchase_id is None or not isinstance(requested, list)))):
        raise BridgeFailure("invalid_request")
    transactions = spend_transactions(entries, options_map, cutoff)
    link_members = defaultdict(list)
    for entry in entries:
        if isinstance(entry, Transaction):
            for link in refund_special_links(entry):
                link_members[link].append(entry)
    with localcontext() as context:
        # 只提高精度，避免对用户输入金额做舍入判断。
        length = max((len(row["quantity"]) for row in requested or []
                      if isinstance(row, dict) and isinstance(row.get("quantity"), str)), default=0)
        context.prec = max(context.prec, spend_precision(transactions, length))
        return resolve_refund_preview(transactions, link_members, loaded_files, as_of, refund_id, purchase_id, requested)

def refund_special_links(entry):
    return {link for link in entry.links if link.startswith(REFUND_LINK_PREFIX)}

def resolve_refund_preview(transactions, link_members, loaded_files, as_of, refund_id, purchase_id, requested):
    def unavailable(side, reason="ineligible"):
        return {"status": side + "_unavailable", "reason": reason}, None

    indexed = defaultdict(list)
    for entry, expenses in transactions:
        if not expenses and entry.meta.get(REFUND_MARKER) is not True:
            continue
        record = register_transaction(entry)
        indexed[transaction_id(record)].append((entry, expenses, record))
    refunds = indexed.get(refund_id, [])
    if len(refunds) != 1:
        return unavailable("refund", "ambiguous" if refunds else "ineligible")
    refund, expenses, refund_record = refunds[0]
    accepted, by_link, originals = linked_refunds(transactions)
    refunded = refund_amounts(expenses)
    if (refund.meta.get(REFUND_MARKER) is not True or id(refund) in accepted
        or not refunded or any(number > 0 for _, number, _ in expenses)):
        return unavailable("refund")
    refund_links = refund_special_links(refund)
    current_link = refund_link(refund)
    def unique_original(link):
        return sum(entry.meta.get(REFUND_MARKER) is not True for entry in link_members[link]) == 1

    if refund_links and (not current_link or len(refund_links) > 1
                         or (len(link_members[current_link]) > 1 and not unique_original(current_link))):
        return unavailable("refund", "ambiguous")
    # 待归属退款可复用只出现一次的孤立链接。含其他记录的组必须已有原消费。
    if current_link and len(link_members[current_link]) > 1 and not originals.get(current_link):
        return unavailable("refund", "ambiguous")

    def eligible(match):
        purchase, purchase_expenses, _ = match
        if purchase.date > refund.date or purchase.meta.get(REFUND_MARKER) is True:
            return None
        purchase_links = refund_special_links(purchase)
        link = refund_link(purchase)
        if purchase_links and (not link or len(purchase_links) > 1 or not unique_original(link)):
            return None
        if current_link:
            matches_existing_link = link == current_link if originals.get(current_link) else link is None
            if not matches_existing_link:
                return None
        capacity = by_link.get(link)
        if capacity is None:
            capacity = purchase_capacity(purchase_expenses)
        accounts = refund_accounts(purchase_expenses)
        if any(sum(max(capacity[account, commodity], 0) for account in accounts[commodity]) < quantity
               for commodity, quantity in refunded.items()):
            return None
        return capacity, accounts

    if purchase_id is None:
        candidates = []
        for identifier, matches in reversed(list(indexed.items())):
            if eligible(matches[0]) is not None:
                record = matches[0][2]
                purchase_expenses = matches[0][1]
                amounts = sums((number, commodity) for _, number, commodity in purchase_expenses if commodity in refunded)
                candidates.append({"transactionId": identifier, "date": record["date"], "payee": record["payee"],
                                   "narration": record["narration"], "amounts": amounts, "ambiguous": len(matches) > 1})
        return {"status": "choose_purchase", "refund": refund_record, "candidates": candidates}, None

    matches = indexed.get(purchase_id, [])
    if len(matches) != 1:
        return unavailable("purchase", "ambiguous" if matches else "ineligible")
    purchase, _, purchase_record = matches[0]
    available = eligible(matches[0])
    if available is None:
        return unavailable("purchase")
    capacity, accounts = available
    fields = {"refund": refund_record, "purchase": purchase_record, "month": purchase_record["date"][:7]}
    if requested is not None:
        allocation = validate_refund_allocation(refunded, accounts, requested)
    elif all(len(accounts[commodity]) == 1 for commodity in refunded):
        allocation = [(next(iter(accounts[commodity])), quantity.copy_negate(), commodity)
                      for commodity, quantity in refunded.items()]
    else:
        allocation = None
    if allocation is None or not allocation_fits(allocation, capacity):
        return {
            "status": "allocate", **fields, "invalidAllocation": requested is not None,
            "amounts": [amount(quantity, commodity) for commodity, quantity in refunded.items()],
            "options": [{"account": account, **amount(capacity[account, commodity], commodity)}
                        for commodity in refunded for account in sorted(accounts[commodity])
                        if capacity[account, commodity] > 0],
        }, None

    allocations = [{"account": account, **amount(quantity.copy_negate(), commodity)}
                   for account, quantity, commodity in sorted(allocation)]
    # 仅返回摘要。路径身份和完整加载集合参与摘要，但不向账户页公开。
    snapshot = transaction_id({
        "asOf": as_of, "refundId": refund_id, "purchaseId": purchase_id, "allocations": allocations,
        "files": [(str(file), hashlib.sha256(file.read_bytes()).hexdigest()) for file in sorted(loaded_files)],
    })
    return {"status": "ready", **fields, "allocations": allocations, "snapshot": snapshot}, (refund, purchase)

def header_comment(line):
    quoted = False
    escaped = False
    for index, char in enumerate(line):
        if escaped:
            escaped = False
        elif quoted and char == "\\":
            escaped = True
        elif char == '"':
            quoted = not quoted
        elif char == ";" and not quoted:
            return index
    return len(line)

def source_lines(entry, files):
    source = Path(entry.meta["filename"])
    line = entry.meta["lineno"] - 1
    if source not in files or not source.is_file() or source.resolve() != source:
        raise BridgeFailure("invalid_ledger_layout")
    return source, line

def validate_refund_timeline(entries, options_map, refund, purchase, updated_refund, updated_purchase):
    """时间线验证：把两端交易按本次关联替换后重算全部退款归属，
    避免本次关联挤掉在较晚日期已归属的退款。"""
    transactions = spend_transactions(entries, options_map, date.max)
    changed = [(updated_refund if entry is refund else updated_purchase if entry is purchase else entry, amounts)
               for entry, amounts in transactions]
    with localcontext() as context:
        context.prec = spend_precision(changed)
        accepted, _, _ = linked_refunds(transactions)
        updated, _, _ = linked_refunds(changed)
        if id(updated_refund) not in updated or set(updated) != set(accepted) | {id(updated_refund)}:
            raise BridgeFailure("preview_stale")

def plan_line_edits(parsed, lines, changes, refund, link, allocation_line, allocation):
    """行手术：按加载器行号定位两端交易，核对原始分录后只替换链接及退款分配元数据，
    保留同一文件的原始换行、注释、标题及分录。refund 以对象身份区分退款与原消费两端的改法。
    返回（按行号倒序的替换三元组、与原文件行号对齐的期望分录映射）。"""
    expected = dict(parsed)
    line_edits = []
    for index, entry, desired in sorted(changes, key=lambda item: item[0], reverse=True):
        raw = parsed.get(index)
        if raw is None or raw.date != entry.date or raw.links != entry.links:
            raise BridgeFailure("preview_stale")
        header = lines[index]
        offset = header_comment(header.rstrip("\r\n"))
        prefix = header[:offset].rstrip()
        if link not in entry.links:
            line_edits.append((index, 1, prefix + " ^" + link + header[len(prefix):]))
        if entry is refund:
            metadata = None
            for number in range(index + 1, len(lines)):
                line = lines[number]
                if line.strip() and not line.startswith((" ", "\t")):
                    break
                if re.match(r"^[ \t]+" + REFUND_ALLOCATION + r":[ \t]", line):
                    metadata = number
                    break
                if re.match(r"^[ \t]+(?:[*!?&] +)?[^ \t;]+:", line) and not re.match(r"^[ \t]+[a-z][a-z0-9-]*:", line):
                    break
            if metadata is None:
                newline = "\r\n" if header.endswith("\r\n") else "\n"
                line_edits.append((index + 1, 0, allocation_line + newline))
            else:
                line = lines[metadata]
                start = len(line) - len(line.lstrip(" \t"))
                end = header_comment(line.rstrip("\r\n"))
                content = line[:end].rstrip()
                line_edits.append((metadata, 1, line[:start] + allocation_line.lstrip() + line[len(content):]))
        expected[index] = raw._replace(links=desired.links,
            meta={**raw.meta, REFUND_ALLOCATION: allocation} if entry is refund else raw.meta)
    return line_edits, expected

def verify_reparsed_edits(original, actual, expected):
    """重解析验证：行号随插入的元数据行改变；忽略解析器位置，
    逐条比较指令、完整分录及其元数据。"""
    from beancount.core.data import Transaction
    def semantic(entry):
        def metadata(value):
            return {key: item for key, item in (value or {}).items() if key not in ("filename", "lineno")}
        value = entry._replace(meta=metadata(entry.meta))
        if isinstance(value, Transaction):
            value = value._replace(postings=[p._replace(meta=metadata(p.meta)) for p in value.postings])
        return value
    if any(semantic(left) != semantic(expected.get(right.meta["lineno"] - 1, right)
           if isinstance(right, Transaction) else right) for left, right in zip(actual, original)):
        raise BridgeFailure("invalid_ledger_layout")

def plan_refund_association(entries, options_map, loaded_files, payload, before):
    """已确认的退款关联写入计划：预览核对、时间线验证、对两端交易做行手术，
    每个文件编辑后的文本经 Beancount 重解析验证才产出字节级替换。"""
    from beancount.core.data import Transaction
    from beancount.parser import parser

    preview, pair = refund_preview(entries, options_map, loaded_files, payload)
    if not pair or preview["snapshot"] != payload.get("snapshot"):
        raise BridgeFailure("preview_stale")

    refund, purchase = pair
    link = refund_link(purchase) or refund_link(refund)
    if link is None:
        link = REFUND_LINK_PREFIX + payload["purchaseId"]
        if any(link in entry.links for entry in entries if isinstance(entry, Transaction)):
            raise BridgeFailure("preview_stale")
    allocation = json.dumps(preview["allocations"], ensure_ascii=False, separators=(",", ":"))
    allocation_line = f'  {REFUND_ALLOCATION}: "{escape_narration(allocation)}"'

    updated_refund = refund._replace(links=refund.links | {link}, meta={**refund.meta, REFUND_ALLOCATION: allocation})
    updated_purchase = purchase._replace(links=purchase.links | {link})
    validate_refund_timeline(entries, options_map, refund, purchase, updated_refund, updated_purchase)

    all_edits = defaultdict(list)
    for entry, desired in ((purchase, updated_purchase), (refund, updated_refund)):
        source, index = source_lines(entry, before)
        all_edits[source].append((index, entry, desired))
    edits = []
    for source, changes in all_edits.items():
        text = source.read_bytes().decode("utf8")
        if hashlib.sha256(text.encode("utf8")).hexdigest() != before[source]:
            raise BridgeFailure("preview_stale")
        lines = text.splitlines(keepends=True)
        original, errors, _ = parser.parse_string(text)
        if errors:
            raise BridgeFailure("invalid_ledger_layout")
        parsed = {entry.meta["lineno"] - 1: entry for entry in original if isinstance(entry, Transaction)}
        line_edits, expected = plan_line_edits(parsed, lines, changes, refund, link, allocation_line, allocation)
        offsets = [0]
        for line in lines:
            offsets.append(offsets[-1] + len(line.encode("utf8")))
        for index, count, replacement in sorted(line_edits, reverse=True):
            lines[index:index + count] = [replacement]
        result = "".join(lines)
        actual, errors, _ = parser.parse_string(result)
        if errors or len(actual) != len(original):
            raise BridgeFailure("invalid_ledger_layout")
        verify_reparsed_edits(original, actual, expected)
        if line_edits:
            edits.append({"file": str(source), "after": hashlib.sha256(result.encode("utf8")).hexdigest(),
                          "edits": [{"offset": offsets[i], "length": offsets[i + count] - offsets[i], "text": value}
                                    for i, count, value in sorted(line_edits, reverse=True)]})
    return {"files": [{"file": str(file), "hash": value} for file, value in before.items()], "edits": edits}

def escape_narration(value):
    return value.replace("\\", "\\\\").replace('"', '\\"')

def build_candidate_text(transactions):
    """把候选输入 {date, description, postings[{account, amount?}]} 组装为 Beancount 语法的纯文本。"""
    blocks = []
    for item in transactions:
        date_str = item.get("date")
        description = item.get("description")
        postings = item.get("postings")
        if not isinstance(date_str, str) or not isinstance(description, str) or not isinstance(postings, list) or not postings:
            raise BridgeFailure("invalid_transaction_batch")
        try:
            date.fromisoformat(date_str)
        except ValueError:
            raise BridgeFailure("invalid_transaction_batch")
        if len(postings) < 2 or sum(1 for posting in postings if not posting.get("amount")) > 1:
            raise BridgeFailure("invalid_transaction_batch")
        lines = [f'{date_str} * "{escape_narration(description)}"']
        for posting in postings:
            account = posting.get("account")
            amount = posting.get("amount")
            if not isinstance(account, str) or not account.strip():
                raise BridgeFailure("invalid_transaction_batch")
            account = account.strip()
            if amount is None or amount == "":
                if amount is not None and not isinstance(amount, str):
                    raise BridgeFailure("invalid_transaction_batch")
                lines.append(f"  {account}")
            else:
                if not isinstance(amount, str) or not amount.strip():
                    raise BridgeFailure("invalid_transaction_batch")
                lines.append(f"  {account}  {amount.strip()}")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)

def parse_and_book(text, options_map):
    """解析候选文本并按正式账本的 options 完成 booking；任何候选自身问题都是 invalid_transaction_batch。"""
    from beancount.parser import booking, parser
    parsed, parse_errors, _ = parser.parse_string(text)
    if parse_errors:
        raise BridgeFailure("invalid_transaction_batch")
    booked, booking_errors = booking.book(parsed, options_map)
    if booking_errors:
        raise BridgeFailure("invalid_transaction_batch")
    for entry in booked:
        currencies = {posting.units.currency for posting in entry.postings}
        if len(currencies) != 1:
            raise BridgeFailure("invalid_transaction_batch")
    return booked

def open_directives(entries):
    from beancount.core.data import Close, Open
    opens, closes = {}, {}
    for entry in entries:
        if isinstance(entry, Open):
            opens.setdefault(entry.account, entry)
        elif isinstance(entry, Close):
            closes[entry.account] = entry
    return opens, closes

def check_candidate_accounts(entries, formal_entries):
    """候选账户必须大小写精确声明、在交易日期开放、且商品未被 Open 限定排除。"""
    opens, closes = open_directives(formal_entries)
    for entry in entries:
        for posting in entry.postings:
            declared = opens.get(posting.account)
            if declared is None:
                raise BridgeFailure("undeclared_account")
            if entry.date < declared.date:
                raise BridgeFailure("invalid_transaction_batch")
            closed = closes.get(posting.account)
            if closed is not None and entry.date >= closed.date:
                raise BridgeFailure("invalid_transaction_batch")
            if declared.currencies and posting.units.currency not in declared.currencies:
                raise BridgeFailure("invalid_transaction_batch")

def validate_combined(entries, options_map):
    """正式账本已独立通过强化校验；组合后的任何校验失败都归因于候选。"""
    from beancount.ops import validation
    if validation.validate(entries, options_map, extra_validations=validation.HARDCORE_VALIDATIONS):
        raise BridgeFailure("invalid_transaction_batch")

def canonical_transaction_texts(entries):
    from beancount.parser import printer
    texts = []
    for entry in entries:
        buffer = io.StringIO()
        printer.print_entry(entry, file=buffer)
        texts.append(buffer.getvalue().rstrip("\n") + "\n")
    return texts

def summarize_candidates(entries):
    totals = defaultdict(lambda: defaultdict(Decimal))
    for entry in entries:
        for posting in entry.postings:
            root = posting.account.split(":", 1)[0]
            if root == "Income":
                totals[posting.units.currency]["income"] -= posting.units.number
            elif root == "Expenses":
                totals[posting.units.currency]["expense"] += posting.units.number
    rows = []
    for currency in sorted(totals):
        income = totals[currency]["income"]
        expense = totals[currency]["expense"]
        rows.append({"commodity": currency, "income": decimal(income), "expenses": decimal(expense), "netIncome": decimal(income - expense)})
    return rows

def account_root(account):
    return account.split(":", 1)[0]

def transaction_size(entry):
    totals = defaultdict(Decimal)
    for posting in entry.postings:
        totals[posting.units.currency] += abs(posting.units.number)
    return {currency: totals[currency] / 2 for currency in totals}

def funding_accounts(entry):
    return sorted({posting.account for posting in entry.postings if account_root(posting.account) in {"Assets", "Liabilities", "Equity"}})

def expense_accounts(entry):
    return sorted({posting.account for posting in entry.postings if account_root(posting.account) == "Expenses"})

def duplicate_reasons(existing, size, funding, expenses, narration):
    """资金账户集合大小写精确匹配且交易规模一致时，返回命中的提醒原因。"""
    if transaction_size(existing) != size or funding_accounts(existing) != funding:
        return []
    reasons = []
    if (existing.payee is None or existing.payee == "") and existing.narration == narration:
        reasons.append("same_payee_and_narration")
    if expenses and expense_accounts(existing) == expenses:
        reasons.append("same_expense_accounts")
    return reasons

def duplicate_warnings(entries, candidates):
    """候选日期前后 3 天（含首尾），同时比较正式账本与同批较早候选；每对只提醒一次。"""
    from beancount.core.data import Transaction
    warnings = []
    for index, candidate in enumerate(candidates):
        begin = candidate.date - timedelta(days=3)
        end = candidate.date + timedelta(days=4)
        size = transaction_size(candidate)
        funding = funding_accounts(candidate)
        expenses = expense_accounts(candidate)
        narration = candidate.narration
        comparisons = [
            ("ledger", None, existing)
            for existing in entries
            if isinstance(existing, Transaction)
        ] + [
            ("batch", earlier_index, candidates[earlier_index])
            for earlier_index in range(index)
        ]
        for source, matched_index, existing in comparisons:
            if not (begin <= existing.date < end): continue
            reasons = duplicate_reasons(existing, size, funding, expenses, narration)
            if reasons:
                warnings.append({
                    "candidateIndex": index,
                    "source": source,
                    "matchedCandidateIndex": matched_index,
                    "existingDate": existing.date.isoformat(),
                    "existingPayee": existing.payee,
                    "existingNarration": existing.narration,
                    "reasons": reasons,
                })
    return warnings

def preview_response(entries, options_map, loaded_files, payload):
    candidates = parse_and_book(build_candidate_text(payload.get("transactions")), options_map)
    check_candidate_accounts(candidates, entries)
    validate_combined(entries + candidates, options_map)
    texts = canonical_transaction_texts(candidates)
    return {
        "validation": "passed",
        "transactions": texts,
        "transactionText": "\n".join(texts),
        "amountSummary": summarize_candidates(candidates),
        "duplicateWarnings": duplicate_warnings(entries, candidates),
        # 内部字段：TypeScript 写入 module 依据本 op 实际加载的 include 图计算快照，不进入公开预览 DTO。
        "loadedFiles": [str(file) for file in loaded_files],
    }

def validate_candidates_response(entries, options_map, loaded_files, payload):
    text = payload.get("transactionText")
    if not isinstance(text, str) or not text.strip():
        raise BridgeFailure("invalid_transaction_batch")
    candidates = parse_and_book(text, options_map)
    check_candidate_accounts(candidates, entries)
    validate_combined(entries + candidates, options_map)
    # 内部字段：提交时重新校验的加载文件集合，供 TypeScript 比对 include 集合是否变化。
    return {"valid": True, "loadedFiles": [str(file) for file in loaded_files]}

def validate_refund_files_response(root, payload):
    """退款发布授权后的最终校验：重新枚举完整 include 图，
    按路径比较文件集合与逐文件 SHA-256；集合新增、移除或任一文件
    内容变化都判定预览过期。不加载 Beancount，只比较本次枚举结果。"""
    expected = payload.get("files")
    if not isinstance(expected, list) or not expected:
        raise BridgeFailure("invalid_request")
    expected_map = {}
    for item in expected:
        if not isinstance(item, dict) or not isinstance(item.get("file"), str) or not isinstance(item.get("hash"), str):
            raise BridgeFailure("invalid_request")
        expected_map[item["file"]] = item["hash"]
    current = {str(file): hashlib.sha256(file.read_bytes()).hexdigest() for file in ledger_path(root)[1]}
    if current != expected_map:
        raise BridgeFailure("preview_stale")
    return {"valid": True}

def handle(operation, payload):
    if operation == "probe":
        import beancount, beanquery
        return {"pythonVersion": sys.version.split()[0], "beancountVersion": beancount.__version__, "beanqueryVersion": beanquery.__version__, "beancountAvailable": True}
    root = payload["ledgerDirectory"]
    pending = Path(root) / ".moneypal-refund-pending.json"
    if pending.exists() or pending.is_symlink():
        raise BridgeFailure("write_outcome_uncertain")
    if operation == "validate_refund_files":
        return validate_refund_files_response(root, payload)
    consistency_check = operation in {"refund_association", "refund_preview", "monthly_spend", "register", "transactions_page"}
    before = {file: hashlib.sha256(file.read_bytes()).hexdigest() for file in ledger_path(root)[1]} if consistency_check else None
    entries, options_map, loaded_files = load(root)
    if pending.exists() or pending.is_symlink():
        raise BridgeFailure("write_outcome_uncertain")
    if before is not None and before != {file: hashlib.sha256(file.read_bytes()).hexdigest() for file in loaded_files}:
        raise BridgeFailure("preview_stale")
    if operation == "refund_association":
        return plan_refund_association(entries, options_map, loaded_files, payload, before)
    if operation == "validate": return {"valid": True}
    if operation == "list_accounts":
        from beancount.core.data import Open
        return {"accounts": sorted({entry.account for entry in entries if isinstance(entry, Open)})}
    if operation == "register":
        transactions = entries_to_transactions(entries, payload)
        limit = payload.get("limit")
        result = {"range": applied(payload), "truncated": bool(limit and len(transactions) > limit),
                  "transactions": transactions[:limit] if limit else transactions}
        if payload.get("includeAccountTypes") is True:
            from beancount.parser import options as bean_options
            types = bean_options.get_account_types(options_map)
            result["accountTypes"] = {key: getattr(types, key) for key in ("assets", "liabilities", "income", "expenses")}
        return result
    if operation == "transactions_page":
        return transactions_page_response(entries, options_map, payload)
    if operation == "balance":
        accounts, totals = balances(entries, payload)
        result = {"range": applied(payload), "accounts": accounts, "totals": totals}
        if payload.get("includeAccountTypes") is True:
            from beancount.parser import options as bean_options
            types = bean_options.get_account_types(options_map)
            result["accountTypes"] = {"assets": types.assets, "liabilities": types.liabilities}
        return result
    if operation == "refund_preview":
        result, _ = refund_preview(entries, options_map, loaded_files, payload)
        return result
    if operation == "monthly_spend":
        return monthly_spend_response(entries, options_map, payload)
    if operation == "income_statement":
        # 期间损益表按 [begin, end) 的 posting 聚合：行为等价于 Beancount OPEN/CLOSE
        # 的期间语义（期初不含、期末截断、账户平铺），不合成递归父节点。
        income_accounts, income = balances(entries, payload, {"Income"}, -1)
        expense_rows, expense = balances(entries, payload, {"Expenses"})
        net = sums([(Decimal(a["quantity"]), a["commodity"]) for a in income] + [(-Decimal(a["quantity"]), a["commodity"]) for a in expense])
        return {"range": applied(payload), "income": {"accounts": income_accounts, "totals": income}, "expenses": {"accounts": expense_rows, "totals": expense}, "netIncome": net}
    if operation == "balance_sheet":
        return balance_sheet_response(entries, options_map, payload)
    if operation == "preview":
        return preview_response(entries, options_map, loaded_files, payload)
    if operation == "validate_candidates":
        return validate_candidates_response(entries, options_map, loaded_files, payload)
    raise BridgeFailure("invalid_request")

def runtime_versions():
    def installed(distribution):
        try:
            return version(distribution)
        except PackageNotFoundError:
            return None
    return {"python": sys.version.split()[0], "beancount": installed("beancount"), "beanquery": installed("beanquery")}

def takeover_write_lock(payload):
    """短时操作：在互斥区内原子交接遗留的通用写锁。锁文件以独占创建协议工作，
    接管只允许把互斥区内比对一致的已核验旧记录原子替换为新记录；内容已被其他
    进程改写时报告未接管，由调用方重新读取并判定。互斥经固定文件的 flock 实现，
    进程终止由内核释放，不产生需要人工清理的遗留互斥锁。锁文件在交接期间始终
    存在；正式文件的发布始终由持有写锁的 Node 进程完成。"""
    directory = Path(payload["ledgerDirectory"])
    lock_path = directory / ".moneypal-write.lock"
    mutex_fd = os.open(str(directory / ".moneypal-refund-takeover.lock"), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        if os.name == "nt":
            import msvcrt
            os.lseek(mutex_fd, 0, os.SEEK_SET)
            msvcrt.locking(mutex_fd, msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(mutex_fd, fcntl.LOCK_EX)
        try:
            if not lock_path.is_file():
                return {"tookOver": False}
            if lock_path.read_text(encoding="utf8") != payload["expected"]:
                return {"tookOver": False}
            replacement = payload["replacement"]
            temp = directory / (".moneypal-write-lock-" + replacement["holder"] + ".tmp")
            handle = os.open(str(temp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(handle, json.dumps(replacement, ensure_ascii=False, separators=(",", ":")).encode("utf8"))
                os.fsync(handle)
            finally:
                os.close(handle)
            os.replace(temp, lock_path)
            try:
                dir_fd = os.open(str(directory), os.O_RDONLY)
            except OSError:
                dir_fd = None
            if dir_fd is not None:
                try:
                    os.fsync(dir_fd)
                except OSError:
                    pass
                finally:
                    os.close(dir_fd)
            return {"tookOver": True}
        finally:
            if os.name == "nt":
                import msvcrt
                try:
                    os.lseek(mutex_fd, 0, os.SEEK_SET)
                    msvcrt.locking(mutex_fd, msvcrt.LK_UNLCK, 1)
                except OSError:
                    pass
            else:
                fcntl.flock(mutex_fd, fcntl.LOCK_UN)
    finally:
        os.close(mutex_fd)

def main():
    # 发行版元数据读取不会导入 Beancount；因此每个响应都能携带运行时信息，
    # 同时布局信任边界仍在任何 Beancount 模块导入之前完成。
    runtime = runtime_versions()
    try:
        # 行协议：请求为单行 JSON，普通请求随即关闭 stdin。
        request = json.loads(sys.stdin.readline())
        if request.get("protocolVersion") != PROTOCOL_VERSION: raise RuntimeError("protocol")
        # 信任边界预检必须在导入 Beancount 之前完成；合法请求随后在
        # 同一子进程中取得版本并完成领域操作，不另起探测进程。
        if request.get("operation") != "probe": ledger_path(request["payload"]["ledgerDirectory"])
        if request.get("operation") == "takeover_write_lock":
            result = takeover_write_lock(request["payload"])
        else:
            result = handle(request["operation"], request["payload"])
        response = {"protocolVersion": PROTOCOL_VERSION, "runtime": runtime, "ok": True, "result": result}
    except BridgeFailure as error:
        response = {"protocolVersion": PROTOCOL_VERSION, "runtime": runtime, "ok": False, "error": {"code": error.code, **({"diagnostics": error.diagnostics} if error.diagnostics else {})}}
    except ValueError as error:
        code = str(error)
        response = {"protocolVersion": PROTOCOL_VERSION, "runtime": runtime, "ok": False, "error": {"code": code if code in {"invalid_ledger_layout", "journal_invalid", "invalid_transaction_batch", "undeclared_account", "invalid_request"} else "internal_error"}}
    except Exception:
        response = {"protocolVersion": PROTOCOL_VERSION, "runtime": runtime, "ok": False, "error": {"code": "internal_error"}}
    print(json.dumps(response, ensure_ascii=False, separators=(",", ":")))
if __name__ == "__main__": main()
