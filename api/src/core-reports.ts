import { Controller, Get, Query, Req, UseGuards } from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query } from "./db";

@Controller("finance/reports")
@UseGuards(AuthGuard)
export class CoreReportsController {
  @Get("core")
  async core(@Req() req:AuthedRequest,@Query("from") from?:string,@Query("to") to?:string){
    const org=req.principal.organizationId,start=from&&/^\d{4}-\d{2}-\d{2}$/.test(from)?from:"2000-01-01",end=to&&/^\d{4}-\d{2}-\d{2}$/.test(to)?to:"2999-12-31";
    const [sales,stock,profit,receivables,payables]=await Promise.all([
      query("SELECT issued_at::date AS date,currency,COALESCE(SUM(total_minor),0)::text AS sales_minor,COUNT(*)::int AS invoice_count FROM finance.invoices WHERE organization_id=$1 AND status IN ('issued','paid') AND issued_at::date BETWEEN $2::date AND $3::date GROUP BY issued_at::date,currency ORDER BY date DESC",[org,start,end]),
      query(`SELECT p.id,p.sku,p.name,p.unit,p.reorder_level,COALESCE(SUM(m.quantity_delta),0)::int AS stock_on_hand,${req.principal.canViewCost?"p.cost_price_minor,(COALESCE(SUM(m.quantity_delta),0)*p.cost_price_minor)::text AS stock_value_minor,":""}(COALESCE(SUM(m.quantity_delta),0)<=p.reorder_level) AS low_stock FROM inventory.products p LEFT JOIN inventory.stock_movements m ON m.organization_id=p.organization_id AND m.product_id=p.id WHERE p.organization_id=$1 AND p.is_active GROUP BY p.id ORDER BY low_stock DESC,lower(p.name)`,[org]),
      req.principal.canViewCost?query("SELECT i.currency,COALESCE(SUM(l.quantity*l.unit_price_minor),0)::text AS sales_minor,COALESCE(SUM(l.quantity*p.cost_price_minor),0)::text AS cost_minor,COALESCE(SUM(l.quantity*(l.unit_price_minor-p.cost_price_minor)),0)::text AS profit_minor FROM finance.invoice_lines l JOIN finance.invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id LEFT JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id WHERE i.organization_id=$1 AND i.status IN ('issued','paid') AND i.issued_at::date BETWEEN $2::date AND $3::date GROUP BY i.currency ORDER BY i.currency",[org,start,end]):Promise.resolve({rows:[],rowCount:0}),
      query("SELECT p.name AS customer,i.currency,COALESCE(SUM(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0)),0)::text AS pending_minor FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id LEFT JOIN (SELECT organization_id,invoice_id,SUM(total_minor) AS credited_minor FROM finance.credit_notes GROUP BY organization_id,invoice_id)c ON c.organization_id=i.organization_id AND c.invoice_id=i.id WHERE i.organization_id=$1 AND i.status IN ('issued','paid') GROUP BY p.name,i.currency HAVING SUM(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0))>0 ORDER BY p.name",[org]),
      query("SELECT p.name AS supplier,'INR'::text AS currency,(p.opening_balance_minor+COALESCE(x.total,0)-COALESCE(y.paid,0))::text AS pending_minor FROM core.parties p LEFT JOIN (SELECT supplier_id,SUM(total_minor) total FROM finance.purchases WHERE organization_id=$1 AND status IN ('posted','confirmed') GROUP BY supplier_id)x ON x.supplier_id=p.id LEFT JOIN (SELECT supplier_id,SUM(amount_minor) paid FROM finance.supplier_payments WHERE organization_id=$1 GROUP BY supplier_id)y ON y.supplier_id=p.id WHERE p.organization_id=$1 AND p.kind='vendor' AND p.opening_balance_minor+COALESCE(x.total,0)-COALESCE(y.paid,0)>0 ORDER BY p.name",[org]),
    ]);
    return{sales:sales.rows,stock:stock.rows,...(req.principal.canViewCost?{profit:profit.rows}:{}),receivables:receivables.rows,payables:payables.rows};
  }
}
