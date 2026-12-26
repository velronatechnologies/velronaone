"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Input, PageHeader, Select } from "./ui";

type Request = <T>(path: string, method?: string, body?: object) => Promise<T>;
type Account = {
  id: string;
  name: string;
  account_type: "cash" | "bank" | "upi";
  is_default: boolean;
  is_active: boolean;
  opening_balance_minor: string;
  opening_date: string;
  balance_minor: string;
};
type Category = { id: string; name: string; is_system: boolean };
type Expense = {
  id: string;
  expense_date: string;
  amount_minor: string;
  paid_to: string;
  payment_mode: string;
  bill_reference: string | null;
  notes: string | null;
  vendor_gstin: string | null;
  taxable_minor: string;
  cgst_minor: string;
  sgst_minor: string;
  igst_minor: string;
  account_id: string;
  account_name: string;
  category_id: string;
  category: string;
};
type Movement = {
  id: string;
  account_id: string;
  account_name: string;
  account_type: string;
  movement_type: string;
  direction: "in" | "out";
  amount_minor: string;
  occurred_on: string;
  reference: string;
  source_type: string;
  source_id: string;
  source_document_type: string;
  source_document_id: string;
  transfer_id: string | null;
  running_balance_minor: string;
};
type DayBook = {
  from: string;
  to: string;
  accounts: {
    id: string;
    name: string;
    account_type: string;
    opening_minor: string;
    money_in_minor: string;
    money_out_minor: string;
    closing_minor: string;
  }[];
  rows: Movement[];
};
type Template = {
  id: string;
  name: string;
  paid_to: string;
  amount_minor: string;
  payment_mode: string;
  due_day: number;
  notes: string | null;
  category_id: string;
  account_id: string;
  category: string;
  account_name: string;
  is_active: boolean;
};
type Report = {
  from: string;
  to: string;
  by_category: { category: string; amount_minor: string; count: number }[];
  by_month: { expense_month: string; amount_minor: string }[];
  by_account: { account: string; amount_minor: string; count: number }[];
};
type Pnl = {
  sales_net_minor: string;
  cogs_minor: string;
  gross_profit_minor: string;
  expenses_minor: string;
  net_profit_estimate_minor: string;
  notice: string;
  expenses_by_category: { category: string; amount_minor: string }[];
};
type MoneySummary = {
  cash_minor: string;
  bank_minor: string;
  upi_minor: string;
  expenses_month_minor: string;
  net_cash_flow_month_minor: string;
};
type Section = "daybook" | "expenses" | "accounts" | "reports";
const today = () => new Date().toLocaleDateString("en-CA");
const firstOfMonth = () => `${today().slice(0, 7)}-01`;
const amount = (minor: string | number) =>
  `₹${(Number(minor || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const toMinor = (value: string) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || Math.round(n * 100) !== n * 100)
    throw new Error(
      "Enter a non-negative amount with up to two decimal places.",
    );
  return Math.round(n * 100);
};
const qs = (values: Record<string, string>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v) q.set(k, v);
  return q.size ? `?${q}` : "";
};
const movementLabel = (value: string) =>
  value.replaceAll("_", " ").replace(/\b\w/g, (x) => x.toUpperCase());

export default function MoneyView({
  api,
  role,
  canViewProfit,
  onNotice,
  onOpenSource,
}: {
  api: Request;
  role: string;
  canViewProfit: boolean;
  onNotice: (value: string) => void;
  onOpenSource?: (type: string, id: string) => void;
}) {
  const [section, setSection] = useState<Section>("daybook");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dayBook, setDayBook] = useState<DayBook | null>(null);
  const [summary, setSummary] = useState<MoneySummary | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [pnl, setPnl] = useState<Pnl | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(today());
  const [accountFilter, setAccountFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [verifyAccount, setVerifyAccount] = useState("");
  const [expense, setExpense] = useState({
    categoryId: "",
    accountId: "",
    expenseDate: today(),
    amount: "",
    paidTo: "",
    paymentMode: "cash",
    billReference: "",
    notes: "",
    vendorGstin: "",
    taxable: "",
    cgst: "0.00",
    sgst: "0.00",
    igst: "0.00",
  });
  const [accountDraft, setAccountDraft] = useState({
    name: "",
    accountType: "bank",
    openingBalance: "0.00",
    openingDate: today(),
  });
  const [transfer, setTransfer] = useState({
    fromAccountId: "",
    toAccountId: "",
    amount: "",
    date: today(),
    reference: "",
    notes: "",
  });
  const [categoryName, setCategoryName] = useState("");
  const [template, setTemplate] = useState({
    name: "",
    paidTo: "",
    amount: "",
    paymentMode: "bank_transfer",
    dueDay: "1",
    categoryId: "",
    accountId: "",
    notes: "",
  });
  const [cashCount, setCashCount] = useState({
    accountId: "",
    date: today(),
    counted: "",
    reason: "",
  });
  const isOwner = role === "owner" || role === "admin";
  const canManageExpenses = isOwner || role === "manager";

  const load = useCallback(async () => {
    try {
      const accountsData = await api<Account[]>("/money/accounts");
      setAccounts(accountsData);
      const [cats, day, summaryData, expenseRows, reportData, templatesData] =
        await Promise.all([
          api<Category[]>("/money/categories"),
          api<DayBook>(
            `/money/day-book${qs({ from, to, accountId: accountFilter, type: typeFilter })}`,
          ),
          api<MoneySummary>("/money/summary"),
          api<Expense[]>(
            `/expenses${qs({ from, to, accountId: accountFilter })}`,
          ),
          api<Report>(`/money/expense-report${qs({ from, to })}`),
          api<Template[]>("/money/recurring"),
        ]);
      setCategories(cats);
      setDayBook(day);
      setSummary(summaryData);
      setExpenses(expenseRows);
      setReport(reportData);
      setTemplates(templatesData);
      if (canViewProfit) {
        setPnl(await api<Pnl>(`/money/pnl${qs({ from, to })}`));
      } else setPnl(null);
      if (!expense.categoryId && cats[0])
        setExpense((current) => ({ ...current, categoryId: cats[0].id }));
      if (!expense.accountId && accountsData[0])
        setExpense((current) => ({
          ...current,
          accountId: accountsData[0].id,
        }));
      if (!transfer.fromAccountId && accountsData[0])
        setTransfer((current) => ({
          ...current,
          fromAccountId: accountsData[0].id,
          toAccountId:
            accountsData.find((item) => item.id !== accountsData[0].id)?.id ||
            "",
        }));
      if (
        !cashCount.accountId &&
        accountsData.find((item) => item.account_type === "cash")
      )
        setCashCount((current) => ({
          ...current,
          accountId: accountsData.find((item) => item.account_type === "cash")!
            .id,
        }));
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Could not load money records.",
      );
    }
  }, [api, from, to, accountFilter, typeFilter, canViewProfit, onNotice]);
  useEffect(() => {
    void load();
  }, [load]);

  const editRow = (row: Expense) => {
    setEditing(row.id);
    setExpense({
      categoryId: row.category_id,
      accountId: row.account_id,
      expenseDate: row.expense_date.slice(0, 10),
      amount: (Number(row.amount_minor) / 100).toFixed(2),
      paidTo: row.paid_to,
      paymentMode: row.payment_mode,
      billReference: row.bill_reference || "",
      notes: row.notes || "",
      vendorGstin: row.vendor_gstin || "",
      taxable: (Number(row.taxable_minor) / 100).toFixed(2),
      cgst: (Number(row.cgst_minor) / 100).toFixed(2),
      sgst: (Number(row.sgst_minor) / 100).toFixed(2),
      igst: (Number(row.igst_minor) / 100).toFixed(2),
    });
    setShowExpenseForm(true);
  };
  async function saveExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = {
        categoryId: expense.categoryId,
        accountId: expense.accountId,
        expenseDate: expense.expenseDate,
        amountMinor: toMinor(expense.amount),
        paidTo: expense.paidTo,
        paymentMode: expense.paymentMode,
        billReference: expense.billReference,
        notes: expense.notes,
        vendorGstin: expense.vendorGstin || null,
        taxableMinor: toMinor(expense.taxable || expense.amount),
        cgstMinor: toMinor(expense.cgst || "0"),
        sgstMinor: toMinor(expense.sgst || "0"),
        igstMinor: toMinor(expense.igst || "0"),
      };
      await api(
        editing ? `/expenses/${editing}` : "/expenses",
        editing ? "PATCH" : "POST",
        body,
      );
      setEditing(null);
      setShowExpenseForm(false);
      setExpense((current) => ({
        ...current,
        amount: "",
        paidTo: "",
        billReference: "",
        notes: "",
        vendorGstin: "",
        taxable: "",
        cgst: "0.00",
        sgst: "0.00",
        igst: "0.00",
      }));
      onNotice(
        editing
          ? "Expense updated and account balance recalculated."
          : "Expense saved and added to the account ledger.",
      );
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "Expense could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function deleteExpense(id: string) {
    if (
      !window.confirm(
        "Delete this expense? It will be removed from balances and reports and retained in the audit log.",
      )
    )
      return;
    setBusy(true);
    try {
      await api(`/expenses/${id}`, "DELETE");
      onNotice("Expense deleted and account balance reversed.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Expense could not be deleted.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/money/accounts", "POST", {
        name: accountDraft.name,
        accountType: accountDraft.accountType,
        openingBalanceMinor: toMinor(accountDraft.openingBalance),
        openingDate: accountDraft.openingDate,
      });
      setAccountDraft({
        name: "",
        accountType: "bank",
        openingBalance: "0.00",
        openingDate: today(),
      });
      setShowAccountForm(false);
      onNotice("Account created; opening balance is in its ledger.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Account could not be created.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function createTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/money/transfers", "POST", {
        ...transfer,
        amountMinor: toMinor(transfer.amount),
      });
      setTransfer((current) => ({
        ...current,
        amount: "",
        reference: "",
        notes: "",
      }));
      setShowTransferForm(false);
      onNotice("Transfer recorded as paired account movements.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Transfer could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await api<Category>("/money/categories", "POST", {
        name: categoryName,
      });
      setCategoryName("");
      setShowCategoryForm(false);
      setExpense((current) => ({ ...current, categoryId: created.id }));
      onNotice("Expense category added.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "Category could not be added.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/money/recurring", "POST", {
        ...template,
        amountMinor: toMinor(template.amount),
        dueDay: Number(template.dueDay),
      });
      setTemplate({
        name: "",
        paidTo: "",
        amount: "",
        paymentMode: "bank_transfer",
        dueDay: "1",
        categoryId: categories[0]?.id || "",
        accountId: accounts[0]?.id || "",
        notes: "",
      });
      setShowTemplateForm(false);
      onNotice(
        "Recurring reminder saved. It will not post until you generate an expense.",
      );
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "Reminder could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function generateTemplate(row: Template) {
    setBusy(true);
    try {
      await api(`/money/recurring/${row.id}/generate`, "POST", {
        expenseDate: today(),
      });
      onNotice("Expense generated from reminder after confirmation.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Expense could not be generated.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ variance_minor: string }>(
        "/money/cash-verifications",
        "POST",
        {
          accountId: cashCount.accountId,
          date: cashCount.date,
          countedBalanceMinor: toMinor(cashCount.counted),
          reason: cashCount.reason,
        },
      );
      onNotice(
        `Cash count recorded. Variance ${amount(Math.abs(Number(result.variance_minor)))} ${Number(result.variance_minor) < 0 ? "short" : "over"}.`,
      );
      setCashCount((current) => ({ ...current, counted: "", reason: "" }));
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Cash count could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function capital(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api("/money/capital", "POST", {
        accountId: String(data.get("accountId")),
        amountMinor: toMinor(String(data.get("amount") || "")),
        date: String(data.get("date")),
        direction: String(data.get("direction")),
        reference: String(data.get("reference")),
      });
      event.currentTarget.reset();
      onNotice("Capital or drawing movement recorded.");
      await load();
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Movement could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function exportSheet(name: string, rows: Record<string, unknown>[]) {
    try {
      const xlsx = await import("xlsx");
      const workbook = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(
        workbook,
        xlsx.utils.json_to_sheet(rows),
        name.slice(0, 31),
      );
      xlsx.writeFile(
        workbook,
        `velrona-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${from}-${to}.xlsx`,
      );
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : "Excel export could not be created.",
      );
    }
  }

  return (
    <div className="money-workspace">
      <PageHeader
        title="Expenses & day book"
        subtitle="Track cash, bank balances and every business expense in the same account ledger."
        action={
          canManageExpenses ? (
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null);
                setShowExpenseForm(true);
              }}
            >
              Record expense
            </Button>
          ) : undefined
        }
      />
      <div className="money-summary-grid">
        {summary && (
          <>
            <Card>
              <span className="money-label">Cash in hand</span>
              <strong>{amount(summary.cash_minor)}</strong>
            </Card>
            <Card>
              <span className="money-label">Bank balance</span>
              <strong>{amount(summary.bank_minor)}</strong>
            </Card>
            <Card>
              <span className="money-label">Expenses this month</span>
              <strong>{amount(summary.expenses_month_minor)}</strong>
            </Card>
            <Card>
              <span className="money-label">Net cash flow this month</span>
              <strong>{amount(summary.net_cash_flow_month_minor)}</strong>
            </Card>
          </>
        )}
      </div>
      <div
        className="money-section-tabs"
        role="tablist"
        aria-label="Money workspace sections"
      >
        {(["daybook", "expenses", "accounts", "reports"] as Section[]).map(
          (item) => (
            <Button
              key={item}
              type="button"
              variant={section === item ? "primary" : "secondary"}
              size="small"
              role="tab"
              aria-selected={section === item}
              onClick={() => setSection(item)}
            >
              {item === "daybook"
                ? "Day book"
                : item === "expenses"
                  ? "Expenses"
                  : item === "accounts"
                    ? "Cash & bank accounts"
                    : "Reports & P&L"}
            </Button>
          ),
        )}
      </div>
      <div className="money-range">
        <label>
          From
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          To
          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <Button type="button" onClick={() => void load()}>
          Refresh
        </Button>
      </div>
      {section === "daybook" && (
        <>
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Day book</h2>
                <p className="muted">
                  Every recorded receipt, payment, expense and transfer for the
                  selected dates.
                </p>
              </div>
              <div className="money-filters">
                <label>
                  Account
                  <Select
                    value={accountFilter}
                    onChange={(e) => setAccountFilter(e.target.value)}
                  >
                    <option value="">All accounts</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Transaction type
                  <Select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                  >
                    <option value="">All types</option>
                    {[
                      "opening",
                      "customer_payment",
                      "pos_payment",
                      "supplier_payment",
                      "customer_refund",
                      "supplier_refund",
                      "expense",
                      "owner_drawing",
                      "capital_introduced",
                      "transfer_out",
                      "transfer_in",
                      "cash_variance",
                    ].map((t) => (
                      <option key={t} value={t}>
                        {movementLabel(t)}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>
            </div>
            <div className="money-daybook-cards">
              {dayBook?.accounts.map((a) => (
                <div className="money-balance-card" key={a.id}>
                  <span>{a.name}</span>
                  <small>Opening {amount(a.opening_minor)}</small>
                  <strong>{amount(a.closing_minor)}</strong>
                  <small>
                    In {amount(a.money_in_minor)} · Out{" "}
                    {amount(a.money_out_minor)}
                  </small>
                </div>
              ))}
            </div>
            {dayBook?.rows.length ? (
              <div className="table-wrap">
                <table className="data-table money-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>ACCOUNT</th>
                      <th>TYPE</th>
                      <th>REFERENCE</th>
                      <th>MONEY IN</th>
                      <th>MONEY OUT</th>
                      <th>BALANCE</th>
                      <th>SOURCE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayBook.rows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.occurred_on}</td>
                        <td>{row.account_name}</td>
                        <td>
                          <Badge
                            tone={
                              row.direction === "in"
                                ? "success"
                                : row.movement_type === "cash_variance"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {movementLabel(row.movement_type)}
                          </Badge>
                        </td>
                        <td>{row.reference || "—"}</td>
                        <td className="money-number">
                          {row.direction === "in"
                            ? amount(row.amount_minor)
                            : "—"}
                        </td>
                        <td className="money-number">
                          {row.direction === "out"
                            ? amount(row.amount_minor)
                            : "—"}
                        </td>
                        <td className="money-number">
                          {amount(row.running_balance_minor)}
                        </td>
                        <td>
                          {(onOpenSource &&
                            [
                              "invoice",
                              "customer_receipt",
                              "supplier",
                              "credit_note",
                              "debit_note",
                              "cash_verification",
                            ].includes(row.source_document_type)) ||
                          row.source_document_type === "expense" ? (
                            <button
                              className="inline-link"
                              type="button"
                              onClick={() => {
                                if (row.source_document_type === "expense") {
                                  const expenseRow = expenses.find(
                                    (item) =>
                                      item.id === row.source_document_id,
                                  );
                                  if (expenseRow) {
                                    setSection("expenses");
                                    editRow(expenseRow);
                                  } else
                                    onNotice(
                                      "Expense source is outside the current expense list filter.",
                                    );
                                } else if (
                                  row.source_document_type === "account_opening"
                                )
                                  setSection("accounts");
                                else
                                  onOpenSource?.(
                                    row.source_document_type,
                                    row.source_document_id,
                                  );
                              }}
                            >
                              Open source
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="money-empty">
                <strong>No money movements in this range</strong>
                <span>
                  Opening balances, invoice payments, supplier payments and
                  expenses will show here.
                </span>
              </div>
            )}
          </Card>
          <Card>
            <div className="panel-heading">
              <div>
                <h2>Cash verification</h2>
                <p className="muted">
                  Compare counted cash to the system balance. Any variance posts
                  a dated adjustment and audit entry.
                </p>
              </div>
            </div>
            <form className="form-grid money-form" onSubmit={verify}>
              <label>
                Cash account
                <Select
                  required
                  value={cashCount.accountId}
                  onChange={(e) =>
                    setCashCount({ ...cashCount, accountId: e.target.value })
                  }
                >
                  {accounts
                    .filter((a) => a.account_type === "cash")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </Select>
              </label>
              <label>
                Counted cash (₹)
                <Input
                  required
                  inputMode="decimal"
                  value={cashCount.counted}
                  onChange={(e) =>
                    setCashCount({ ...cashCount, counted: e.target.value })
                  }
                />
              </label>
              <label>
                Count date
                <Input
                  required
                  type="date"
                  value={cashCount.date}
                  onChange={(e) =>
                    setCashCount({ ...cashCount, date: e.target.value })
                  }
                />
              </label>
              <label>
                Reason
                <Input
                  required
                  maxLength={500}
                  value={cashCount.reason}
                  onChange={(e) =>
                    setCashCount({ ...cashCount, reason: e.target.value })
                  }
                />
              </label>
              <Button variant="primary" type="submit" disabled={busy}>
                Record cash count
              </Button>
            </form>
          </Card>
        </>
      )}
      {section === "expenses" && (
        <>
          {showExpenseForm && (
            <Card>
              <div className="panel-heading">
                <div>
                  <h2>{editing ? "Edit expense" : "New expense"}</h2>
                  <p className="muted">
                    Saving updates the paid-from account ledger and expense
                    reports together.
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={() => {
                    setShowExpenseForm(false);
                    setEditing(null);
                  }}
                >
                  Close
                </Button>
              </div>
              <form className="form-grid money-form" onSubmit={saveExpense}>
                <label>
                  Date
                  <Input
                    type="date"
                    required
                    value={expense.expenseDate}
                    onChange={(e) =>
                      setExpense({ ...expense, expenseDate: e.target.value })
                    }
                  />
                </label>
                <label>
                  Category
                  <Select
                    required
                    value={expense.categoryId}
                    onChange={(e) =>
                      setExpense({ ...expense, categoryId: e.target.value })
                    }
                  >
                    <option value="">Choose category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Amount including GST (₹)
                  <Input
                    required
                    inputMode="decimal"
                    placeholder="0.00"
                    value={expense.amount}
                    onChange={(e) =>
                      setExpense({
                        ...expense,
                        amount: e.target.value,
                        taxable: e.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Paid from account
                  <Select
                    required
                    value={expense.accountId}
                    onChange={(e) =>
                      setExpense({ ...expense, accountId: e.target.value })
                    }
                  >
                    <option value="">Choose account</option>
                    {accounts
                      .filter((a) => a.is_active)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label>
                  Paid to
                  <Input
                    required
                    maxLength={160}
                    value={expense.paidTo}
                    onChange={(e) =>
                      setExpense({ ...expense, paidTo: e.target.value })
                    }
                  />
                </label>
                <label>
                  Payment mode
                  <Select
                    value={expense.paymentMode}
                    onChange={(e) =>
                      setExpense({ ...expense, paymentMode: e.target.value })
                    }
                  >
                    {[
                      "cash",
                      "upi",
                      "bank_transfer",
                      "cheque",
                      "card",
                      "other",
                    ].map((m) => (
                      <option key={m} value={m}>
                        {movementLabel(m)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Bill / reference number
                  <Input
                    maxLength={120}
                    value={expense.billReference}
                    onChange={(e) =>
                      setExpense({ ...expense, billReference: e.target.value })
                    }
                  />
                </label>
                <label>
                  Vendor GSTIN (optional)
                  <Input
                    maxLength={15}
                    value={expense.vendorGstin}
                    onChange={(e) =>
                      setExpense({
                        ...expense,
                        vendorGstin: e.target.value.toUpperCase(),
                      })
                    }
                  />
                </label>
                <div className="money-form-section">
                  <strong>GST input credit</strong>
                  <span>
                    Leave taxable amount equal to the total for a non-GST
                    expense.
                  </span>
                </div>
                <label>
                  Taxable amount (₹)
                  <Input
                    inputMode="decimal"
                    value={expense.taxable}
                    onChange={(e) =>
                      setExpense({ ...expense, taxable: e.target.value })
                    }
                  />
                </label>
                <label>
                  CGST (₹)
                  <Input
                    inputMode="decimal"
                    value={expense.cgst}
                    onChange={(e) =>
                      setExpense({ ...expense, cgst: e.target.value })
                    }
                  />
                </label>
                <label>
                  SGST (₹)
                  <Input
                    inputMode="decimal"
                    value={expense.sgst}
                    onChange={(e) =>
                      setExpense({ ...expense, sgst: e.target.value })
                    }
                  />
                </label>
                <label>
                  IGST (₹)
                  <Input
                    inputMode="decimal"
                    value={expense.igst}
                    onChange={(e) =>
                      setExpense({ ...expense, igst: e.target.value })
                    }
                  />
                </label>
                <label className="money-form-wide">
                  Notes
                  <textarea
                    maxLength={1000}
                    value={expense.notes}
                    onChange={(e) =>
                      setExpense({ ...expense, notes: e.target.value })
                    }
                  />
                </label>
                <div className="money-form-actions">
                  <Button
                    type="button"
                    onClick={() => {
                      setShowExpenseForm(false);
                      setEditing(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button variant="primary" type="submit" disabled={busy}>
                    {editing ? "Save expense" : "Add expense"}
                  </Button>
                </div>
              </form>
            </Card>
          )}
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Expenses</h2>
                <p className="muted">
                  {expenses.length} expenses in the selected date range.
                </p>
              </div>
              <div className="money-toolbar-actions">
                {isOwner && (
                  <Button
                    type="button"
                    onClick={() => setShowCategoryForm((v) => !v)}
                  >
                    Manage categories
                  </Button>
                )}
                {canManageExpenses && (
                  <Button
                    variant="primary"
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setShowExpenseForm(true);
                    }}
                  >
                    Add expense
                  </Button>
                )}
              </div>
            </div>
            {showCategoryForm && (
              <form className="money-inline-form" onSubmit={createCategory}>
                <label>
                  New category
                  <Input
                    required
                    maxLength={80}
                    value={categoryName}
                    onChange={(e) => setCategoryName(e.target.value)}
                  />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Add category
                </Button>
              </form>
            )}
            {expenses.length ? (
              <div className="table-wrap">
                <table className="data-table money-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>CATEGORY</th>
                      <th>PAID TO</th>
                      <th>ACCOUNT</th>
                      <th>MODE</th>
                      <th>REFERENCE</th>
                      <th className="money-number">AMOUNT</th>
                      <th>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.map((row) => (
                      <tr key={row.id}>
                        <td>{row.expense_date}</td>
                        <td>{row.category}</td>
                        <td>{row.paid_to}</td>
                        <td>{row.account_name}</td>
                        <td>{movementLabel(row.payment_mode)}</td>
                        <td>{row.bill_reference || "—"}</td>
                        <td className="money-number">
                          {amount(row.amount_minor)}
                        </td>
                        <td>
                          {canManageExpenses ? (
                            <div className="money-row-actions">
                              <Button
                                size="small"
                                type="button"
                                onClick={() => editRow(row)}
                              >
                                Edit
                              </Button>
                              {isOwner && (
                                <Button
                                  size="small"
                                  variant="danger-ghost"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void deleteExpense(row.id)}
                                >
                                  Delete
                                </Button>
                              )}
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="money-empty">
                <strong>No expenses yet</strong>
                <span>
                  Add an expense to update its paid-from account and the
                  reports.
                </span>
              </div>
            )}
          </Card>
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Recurring reminders</h2>
                <p className="muted">
                  Templates remind you when a bill is due. They never post an
                  expense automatically.
                </p>
              </div>
              {canManageExpenses && (
                <Button
                  type="button"
                  onClick={() => setShowTemplateForm((v) => !v)}
                >
                  New reminder
                </Button>
              )}
            </div>
            {showTemplateForm && (
              <form className="form-grid money-form" onSubmit={createTemplate}>
                <label>
                  Reminder name
                  <Input
                    required
                    value={template.name}
                    onChange={(e) =>
                      setTemplate({ ...template, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  Pay to
                  <Input
                    required
                    value={template.paidTo}
                    onChange={(e) =>
                      setTemplate({ ...template, paidTo: e.target.value })
                    }
                  />
                </label>
                <label>
                  Amount (₹)
                  <Input
                    required
                    inputMode="decimal"
                    value={template.amount}
                    onChange={(e) =>
                      setTemplate({ ...template, amount: e.target.value })
                    }
                  />
                </label>
                <label>
                  Due day
                  <Input
                    required
                    type="number"
                    min="1"
                    max="31"
                    value={template.dueDay}
                    onChange={(e) =>
                      setTemplate({ ...template, dueDay: e.target.value })
                    }
                  />
                </label>
                <label>
                  Category
                  <Select
                    required
                    value={template.categoryId}
                    onChange={(e) =>
                      setTemplate({ ...template, categoryId: e.target.value })
                    }
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Account
                  <Select
                    required
                    value={template.accountId}
                    onChange={(e) =>
                      setTemplate({ ...template, accountId: e.target.value })
                    }
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Payment mode
                  <Select
                    value={template.paymentMode}
                    onChange={(e) =>
                      setTemplate({ ...template, paymentMode: e.target.value })
                    }
                  >
                    {[
                      "cash",
                      "upi",
                      "bank_transfer",
                      "cheque",
                      "card",
                      "other",
                    ].map((m) => (
                      <option key={m} value={m}>
                        {movementLabel(m)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Notes
                  <Input
                    value={template.notes}
                    onChange={(e) =>
                      setTemplate({ ...template, notes: e.target.value })
                    }
                  />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Save reminder
                </Button>
              </form>
            )}
            {templates.length ? (
              <div className="table-wrap">
                <table className="data-table money-table">
                  <thead>
                    <tr>
                      <th>REMINDER</th>
                      <th>PAY TO</th>
                      <th>DUE DAY</th>
                      <th>ACCOUNT</th>
                      <th>AMOUNT</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {templates.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td>{row.paid_to}</td>
                        <td>{row.due_day} each month</td>
                        <td>{row.account_name}</td>
                        <td className="money-number">
                          {amount(row.amount_minor)}
                        </td>
                        <td>
                          {canManageExpenses && (
                            <Button
                              size="small"
                              variant="primary"
                              type="button"
                              disabled={busy || !row.is_active}
                              onClick={() => void generateTemplate(row)}
                            >
                              Generate expense
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No recurring expense reminders yet.</p>
            )}
          </Card>
        </>
      )}
      {section === "accounts" && (
        <>
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Cash & bank accounts</h2>
                <p className="muted">
                  Balances come from opening entries and all linked money
                  movements.
                </p>
              </div>
              <div className="money-toolbar-actions">
                {(isOwner || role === "manager") && (
                  <Button
                    type="button"
                    onClick={() => setShowTransferForm((v) => !v)}
                  >
                    Transfer
                  </Button>
                )}
                {isOwner && (
                  <Button
                    variant="primary"
                    type="button"
                    onClick={() => setShowAccountForm((v) => !v)}
                  >
                    Add account
                  </Button>
                )}
              </div>
            </div>
            {accounts.map((account) => (
              <div className="money-account-row" key={account.id}>
                <div>
                  <strong>{account.name}</strong>
                  <small>
                    {movementLabel(account.account_type)}
                    {account.is_default ? " · Default" : ""} · Opening{" "}
                    {amount(account.opening_balance_minor)} on{" "}
                    {account.opening_date}
                  </small>
                </div>
                <Badge tone={account.is_active ? "success" : "neutral"}>
                  {account.is_active ? "Active" : "Inactive"}
                </Badge>
                <strong className="money-number">
                  {amount(account.balance_minor)}
                </strong>
                <div className="money-account-actions">
                  <Button
                    size="small"
                    type="button"
                    onClick={() => {
                      setAccountFilter(account.id);
                      setSection("daybook");
                    }}
                  >
                    Statement
                  </Button>
                  <Button
                    size="small"
                    type="button"
                    onClick={async () => {
                      const statement = await api<DayBook>(
                        `/money/accounts/${account.id}/statement${qs({ from, to })}`,
                      );
                      await exportSheet(
                        `${account.name}-statement`,
                        statement.rows.map((row) => ({
                          Date: row.occurred_on,
                          Type: movementLabel(row.movement_type),
                          Reference: row.reference,
                          "Money in":
                            row.direction === "in"
                              ? Number(row.amount_minor) / 100
                              : 0,
                          "Money out":
                            row.direction === "out"
                              ? Number(row.amount_minor) / 100
                              : 0,
                          Balance: Number(row.running_balance_minor) / 100,
                        })),
                      );
                    }}
                  >
                    Export statement
                  </Button>
                </div>
              </div>
            ))}
          </Card>
          {showAccountForm && (
            <Card>
              <h2>Add account</h2>
              <form className="form-grid money-form" onSubmit={createAccount}>
                <label>
                  Account name
                  <Input
                    required
                    maxLength={100}
                    value={accountDraft.name}
                    onChange={(e) =>
                      setAccountDraft({ ...accountDraft, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  Type
                  <Select
                    value={accountDraft.accountType}
                    onChange={(e) =>
                      setAccountDraft({
                        ...accountDraft,
                        accountType: e.target.value,
                      })
                    }
                  >
                    <option value="bank">Bank</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                  </Select>
                </label>
                <label>
                  Opening balance (₹)
                  <Input
                    required
                    inputMode="decimal"
                    value={accountDraft.openingBalance}
                    onChange={(e) =>
                      setAccountDraft({
                        ...accountDraft,
                        openingBalance: e.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Opening date
                  <Input
                    required
                    type="date"
                    value={accountDraft.openingDate}
                    onChange={(e) =>
                      setAccountDraft({
                        ...accountDraft,
                        openingDate: e.target.value,
                      })
                    }
                  />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Save account
                </Button>
              </form>
            </Card>
          )}
          {showTransferForm && (
            <Card>
              <h2>Transfer between accounts</h2>
              <p className="muted">
                The transfer creates paired account entries and does not affect
                income or expenses.
              </p>
              <form className="form-grid money-form" onSubmit={createTransfer}>
                <label>
                  From
                  <Select
                    required
                    value={transfer.fromAccountId}
                    onChange={(e) =>
                      setTransfer({
                        ...transfer,
                        fromAccountId: e.target.value,
                      })
                    }
                  >
                    {accounts
                      .filter((a) => a.is_active)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label>
                  To
                  <Select
                    required
                    value={transfer.toAccountId}
                    onChange={(e) =>
                      setTransfer({ ...transfer, toAccountId: e.target.value })
                    }
                  >
                    {accounts
                      .filter(
                        (a) => a.is_active && a.id !== transfer.fromAccountId,
                      )
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label>
                  Amount (₹)
                  <Input
                    required
                    inputMode="decimal"
                    value={transfer.amount}
                    onChange={(e) =>
                      setTransfer({ ...transfer, amount: e.target.value })
                    }
                  />
                </label>
                <label>
                  Date
                  <Input
                    required
                    type="date"
                    value={transfer.date}
                    onChange={(e) =>
                      setTransfer({ ...transfer, date: e.target.value })
                    }
                  />
                </label>
                <label>
                  Reference
                  <Input
                    required
                    value={transfer.reference}
                    onChange={(e) =>
                      setTransfer({ ...transfer, reference: e.target.value })
                    }
                  />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Record transfer
                </Button>
              </form>
            </Card>
          )}
          {(role === "owner" || role === "admin") && (
            <Card>
              <h2>Capital and owner drawings</h2>
              <p className="muted">
                Record money introduced to or drawn from the business.
              </p>
              <form className="form-grid money-form" onSubmit={capital}>
                <label>
                  Account
                  <Select name="accountId" required>
                    {accounts
                      .filter((a) => a.is_active)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label>
                  Type
                  <Select name="direction">
                    <option value="capital_introduced">
                      Capital introduced
                    </option>
                    <option value="owner_drawing">Owner drawing</option>
                  </Select>
                </label>
                <label>
                  Amount (₹)
                  <Input name="amount" required inputMode="decimal" />
                </label>
                <label>
                  Date
                  <Input
                    name="date"
                    required
                    type="date"
                    defaultValue={today()}
                  />
                </label>
                <label>
                  Reference
                  <Input name="reference" required maxLength={120} />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Record movement
                </Button>
              </form>
            </Card>
          )}
          {accounts.find((a) => a.account_type === "cash") && (
            <Card>
              <div className="panel-heading">
                <div>
                  <h2>Cash verification</h2>
                  <p className="muted">
                    Count and reconcile physical cash from the day book.
                  </p>
                </div>
              </div>
              <form className="form-grid money-form" onSubmit={verify}>
                <label>
                  Cash account
                  <Select
                    required
                    value={cashCount.accountId}
                    onChange={(e) =>
                      setCashCount({ ...cashCount, accountId: e.target.value })
                    }
                  >
                    {accounts
                      .filter((a) => a.account_type === "cash")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label>
                  Counted amount (₹)
                  <Input
                    required
                    inputMode="decimal"
                    value={cashCount.counted}
                    onChange={(e) =>
                      setCashCount({ ...cashCount, counted: e.target.value })
                    }
                  />
                </label>
                <label>
                  Date
                  <Input
                    required
                    type="date"
                    value={cashCount.date}
                    onChange={(e) =>
                      setCashCount({ ...cashCount, date: e.target.value })
                    }
                  />
                </label>
                <label>
                  Reason
                  <Input
                    required
                    value={cashCount.reason}
                    onChange={(e) =>
                      setCashCount({ ...cashCount, reason: e.target.value })
                    }
                  />
                </label>
                <Button variant="primary" type="submit" disabled={busy}>
                  Record verification
                </Button>
              </form>
            </Card>
          )}
        </>
      )}
      {section === "reports" && (
        <>
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Expense report</h2>
                <p className="muted">
                  By category, month and paid-from account for {from} to {to}.
                </p>
              </div>
              <div className="money-toolbar-actions">
                <Button type="button" onClick={() => window.print()}>
                  Print / Save PDF
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  onClick={() =>
                    void exportSheet("expense-report", [
                      ...(report?.by_category || []).map((row) => ({
                        Group: "By category",
                        Name: row.category,
                        Count: row.count,
                        Amount: Number(row.amount_minor) / 100,
                      })),
                      ...(report?.by_month || []).map((row) => ({
                        Group: "By month",
                        Name: row.expense_month,
                        Count: "",
                        Amount: Number(row.amount_minor) / 100,
                      })),
                      ...(report?.by_account || []).map((row) => ({
                        Group: "By account",
                        Name: row.account,
                        Count: row.count,
                        Amount: Number(row.amount_minor) / 100,
                      })),
                    ])
                  }
                >
                  Export Excel
                </Button>
              </div>
            </div>
            <div className="money-report-grid">
              {[
                {
                  title: "By category",
                  rows: report?.by_category || [],
                  name: "category",
                },
                {
                  title: "By month",
                  rows: report?.by_month || [],
                  name: "expense_month",
                },
                {
                  title: "By account",
                  rows: report?.by_account || [],
                  name: "account",
                },
              ].map((group) => (
                <div className="money-report-card" key={group.title}>
                  <h3>{group.title}</h3>
                  {group.rows.length ? (
                    group.rows.map((row: any) => (
                      <div className="money-report-line" key={row[group.name]}>
                        <span>{row[group.name]}</span>
                        <strong>{amount(row.amount_minor)}</strong>
                      </div>
                    ))
                  ) : (
                    <p className="muted">No expenses in this period.</p>
                  )}
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <div className="money-toolbar">
              <div>
                <h2>Expense input GST</h2>
                <p className="muted">
                  Expense GST input credit is reported separately from sales
                  GST.
                </p>
              </div>
              <Button
                type="button"
                onClick={async () => {
                  const row = await api<any>(
                    `/money/gst-expenses${qs({ from, to })}`,
                  );
                  await exportSheet("expense-gst", [
                    {
                      From: from,
                      To: to,
                      Taxable: Number(row.taxable_minor) / 100,
                      CGST: Number(row.cgst_minor) / 100,
                      SGST: Number(row.sgst_minor) / 100,
                      IGST: Number(row.igst_minor) / 100,
                    },
                  ]);
                }}
              >
                Export GST Excel
              </Button>
            </div>
          </Card>
          {canViewProfit && pnl && (
            <Card className="money-pnl">
              <div className="money-toolbar">
                <div>
                  <h2>Management P&amp;L estimate</h2>
                  <p className="muted">
                    Not audited financial statements. {pnl.notice}
                  </p>
                </div>
                <div className="money-toolbar-actions">
                  <Button type="button" onClick={() => window.print()}>
                    Print / Save PDF
                  </Button>
                  <Button
                    variant="primary"
                    type="button"
                    onClick={() =>
                      void exportSheet("management-pnl", [
                        {
                          From: from,
                          To: to,
                          "Net sales ex GST": Number(pnl.sales_net_minor) / 100,
                          COGS: Number(pnl.cogs_minor) / 100,
                          "Gross profit": Number(pnl.gross_profit_minor) / 100,
                          Expenses: Number(pnl.expenses_minor) / 100,
                          "Net profit estimate":
                            Number(pnl.net_profit_estimate_minor) / 100,
                        },
                      ])
                    }
                  >
                    Export Excel
                  </Button>
                </div>
              </div>
              <div className="money-pnl-grid">
                {[
                  ["Net sales · ex GST", pnl.sales_net_minor],
                  ["Cost of goods sold", pnl.cogs_minor],
                  ["Gross profit", pnl.gross_profit_minor],
                  ["Expenses", pnl.expenses_minor],
                  ["Net profit estimate", pnl.net_profit_estimate_minor],
                ].map(([label, value]) => (
                  <div key={String(label)}>
                    <span>{label}</span>
                    <strong>{amount(String(value))}</strong>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
