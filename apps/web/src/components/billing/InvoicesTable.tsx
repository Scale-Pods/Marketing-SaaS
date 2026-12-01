import { FileText } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export interface InvoiceRow {
  id: string;
  date: string;
  amount: string;
  status: string;
}

export function InvoicesTable({ invoices = [] }: { invoices?: InvoiceRow[] }) {
  return (
    <Card className="space-y-3 p-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Invoices</h2>
        <p className="text-xs text-muted-foreground">
          Downloadable receipts for subscription and credit purchases.
        </p>
      </div>

      {invoices.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="No invoices yet"
          hint="Invoices will appear here once billing is connected and your workspace has its first payment."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead>
              <tr className="border-b border-border/60 text-muted-foreground">
                <th className="py-2.5 pr-4 font-semibold">Invoice</th>
                <th className="py-2.5 pr-4 font-semibold">Date</th>
                <th className="py-2.5 pr-4 font-semibold">Amount</th>
                <th className="py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-3 pr-4 font-medium text-foreground">{inv.id}</td>
                  <td className="py-3 pr-4 text-muted-foreground">{inv.date}</td>
                  <td className="py-3 pr-4 font-mono text-foreground">{inv.amount}</td>
                  <td className="py-3 text-muted-foreground">{inv.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

