import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

const COLUMNS = 'id, stripe_session_id, kind, song_id, created_at';

export type Order = {
  id: string;
  stripe_session_id: string;
  kind: string;
  song_id: string | null;
  created_at: string;
};

// Ordini pagati con l'account oppure, da ospite, con la stessa email.
export async function paidOrders(
  admin: SupabaseClient,
  customer: Customer,
): Promise<Order[]> {
  const paid = () => admin.from('orders').select(COLUMNS).eq('status', 'paid');
  const [byUser, byEmail] = await Promise.all([
    paid().eq('user_id', customer.id),
    paid().is('user_id', null).eq('email', customer.email),
  ]);
  if (byUser.error) throw byUser.error;
  if (byEmail.error) throw byEmail.error;

  return ([...byUser.data, ...byEmail.data] as Order[])
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
