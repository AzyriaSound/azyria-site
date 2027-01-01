import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';

export type Customer = { id: string; email: string };

// Restituisce chi ha fatto l'accesso, o null per i visitatori.
// Solo un'email confermata può dare diritto agli acquisti fatti con quell'email.
export async function getCustomer(
  req: Request,
  admin: SupabaseClient,
): Promise<Customer | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token || token.split('.').length !== 3) return null;

  const { data: { user } } = await admin.auth.getUser(token);
  if (!user?.email || !user.email_confirmed_at) return null;
  return { id: user.id, email: user.email.toLowerCase() };
}

export type Purchase = {
  id: string;
  kind: string;
  song_id: string | null;
  orders: { id: string; stripe_session_id: string; created_at: string };
};

// Prodotti pagati con l'account oppure, da ospite, con la stessa email. Prima i più recenti.
export async function paidItems(
  admin: SupabaseClient,
  customer: Customer,
): Promise<Purchase[]> {
  const paid = () =>
    admin.from('order_items')
      .select('id, kind, song_id, orders!inner(id, stripe_session_id, created_at)')
      .eq('orders.status', 'paid');
  const [byUser, byEmail] = await Promise.all([
    paid().eq('orders.user_id', customer.id),
    paid().is('orders.user_id', null).eq('orders.email', customer.email),
  ]);
  if (byUser.error) throw byUser.error;
  if (byEmail.error) throw byEmail.error;

  return ([...byUser.data, ...byEmail.data] as unknown as Purchase[])
    .sort((a, b) => b.orders.created_at.localeCompare(a.orders.created_at));
}
