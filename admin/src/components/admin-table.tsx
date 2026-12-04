import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

export type TableColumn = { key: string; label: string; mono?: boolean; badge?: boolean; linkPrefix?: string };
type Props = {
  columns: TableColumn[];
  rows: Record<string, unknown>[];
  page?: number;
  total?: number;
  perPage?: number;
  basePath?: string;
  query?: Record<string, string>;
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.valueOf())) return date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  }
  return String(value);
}

function pageHref(basePath: string, page: number, query: Record<string, string>): string {
  const params = new URLSearchParams(query);
  params.set("page", String(page));
  return `${basePath}?${params.toString()}`;
}

export function AdminTable({
  columns,
  rows,
  page = 1,
  total = rows.length,
  perPage = 25,
  basePath,
  query = {},
}: Props) {
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  return (
    <div className="table-panel">
      <div className="table-wrap">
        <table>
          <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={String(row.id ?? row.family_id ?? `${index}`)}>
                {columns.map((column) => {
                  const raw = row[column.key];
                  const value = formatValue(raw);
                  return (
                    <td key={column.key}>
                      {column.linkPrefix ? <Link className={column.mono ? "mono text-link" : "text-link"} href={`${column.linkPrefix}/${encodeURIComponent(value)}`}>{value}</Link>
                        : column.badge ? <span className={`badge ${value === "succeeded" || value === "active" || value === "completed" || value === "false" ? "success" : value === "failed" || value === "denied" || value === "suspended" || value === "true" ? "danger" : "warning"}`}>{value}</span>
                          : <span className={column.mono ? "mono" : undefined}>{value}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!rows.length && <tr><td className="empty" colSpan={columns.length}>No records found.</td></tr>}
          </tbody>
        </table>
      </div>
      {basePath && (
        <div className="pagination">
          <span>{total === 0 ? 0 : (page - 1) * perPage + 1}–{Math.min(page * perPage, total)} of {total}</span>
          <div className="toolbar-form">
            <Link aria-disabled={page <= 1} href={pageHref(basePath, Math.max(1, page - 1), query)}><ChevronLeft size={14} /> Previous</Link>
            <span>Page {page} / {totalPages}</span>
            <Link aria-disabled={page >= totalPages} href={pageHref(basePath, Math.min(totalPages, page + 1), query)}>Next <ChevronRight size={14} /></Link>
          </div>
        </div>
      )}
    </div>
  );
}
