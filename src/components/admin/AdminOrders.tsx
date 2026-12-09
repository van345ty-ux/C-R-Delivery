import React, { useState, useEffect, useCallback } from 'react';
import { Clock, Package, Truck, CheckCircle, Trash2 } from 'lucide-react';
import { supabase } from '../../integrations/supabase/client';
import toast from 'react-hot-toast';
import { RealtimeChannel } from '@supabase/supabase-js';

interface Order {
  id: string;
  user_id: string;
  order_number: number;
  customer_name: string;
  customer_phone: string;
  items: Array<{ name: string; quantity: number; price: number; observations?: string }>;
  total: number;
  delivery_type: 'delivery' | 'pickup';
  payment_method: string;
  address?: string;
  status: string;
  created_at: string;
  change_for?: number | null; // Adicionado campo para o troco
  sushi_egg_delivery_day?: string | null; // Dia de entrega dos Ovos de Sushi
  coupon_used?: string | null; // Adicionado
  change_credit_used?: number | string | null;
  delivery_fee?: number | null; // Adicionado
}

interface AdminOrdersProps {
  onUserUpdate: () => void;
}

export const AdminOrders: React.FC<AdminOrdersProps> = ({ onUserUpdate }) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [onlineCount, setOnlineCount] = useState(0);
  const itemsPerPage = 10;

  const fetchOrders = useCallback(async () => {
    console.log('AdminOrders: fetchOrders called.');
    setLoading(true);

    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        console.error('Error fetching orders:', error);
        toast.error('Erro ao buscar pedidos.');
      } else {
        console.log(`AdminOrders: ${data?.length || 0} pedidos carregados`);
        setOrders(data || []);
      }
    } catch (err) {
      console.error('AdminOrders: Error fetching orders:', err);
      toast.error('Erro ao carregar pedidos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    const playNotificationSound = () => {
      const audio = document.getElementById('login-sound') as HTMLAudioElement;
      if (audio) {
        audio.play().catch(error => {
          console.warn("A reprodução automática do som foi bloqueada pelo navegador.", error);
        });
      }
    };

    const orderChannel: RealtimeChannel = supabase
      .channel('admin-orders-realtime-channel')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'orders',
        },
        (payload) => {
          const newOrder = payload.new as { order_number: number };
          toast.success(`Novo Pedido Recebido! #C&R${newOrder.order_number.toString().padStart(2, '0')}`);
          playNotificationSound();
          fetchOrders(); // Atualiza a lista de pedidos
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(orderChannel);
    };
  }, [fetchOrders]);

  useEffect(() => {
    const presenceChannel = supabase.channel('online-users');

    presenceChannel.on('presence', { event: 'sync' }, () => {
      const newState = presenceChannel.presenceState();
      let count = 0;
      for (const id in newState) {
        if (newState[id] && newState[id].length > 0) {
          count++;
        }
      }
      setOnlineCount(count);
    });

    presenceChannel.subscribe();

    return () => {
      supabase.removeChannel(presenceChannel);
    };
  }, []);

  const getDeliverySteps = () => [
    'Pedido recebido',
    'Em preparação',
    'Pronto para entrega',
    'Saiu para entrega',
    'Entregue'
  ];

  const getPickupSteps = () => [
    'Pedido recebido',
    'Em preparação',
    'Aguardando cliente retirar o pedido',
    'Cliente já fez a retirada'
  ];



  const updateOrderStatus = async (orderId: string, newStatus: string, userId: string) => {
    const { error } = await supabase
      .from('orders')
      .update({ status: newStatus })
      .eq('id', orderId);

    if (error) {
      toast.error('Erro ao atualizar status do pedido.');
    } else {
      // Buscar os dados completos do pedido para enviar a notificação
      const { data: fullOrder } = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .single();

      if (fullOrder) {
        const itemsSubtotal = (fullOrder.items || []).reduce((sum: number, item: Order['items'][number]) => sum + (item.price * item.quantity), 0);
        const deliveryFeeVal = fullOrder.delivery_fee || 0;
        const discountVal = Math.max(0, itemsSubtotal + deliveryFeeVal - fullOrder.total);

        const n8nPayload = {
          project_type: 'delivery',
          workflow_type: 'order_status_update',
          phone_number: fullOrder.customer_phone,
          message_data: {
            order_id: fullOrder.id,
            order_number: `C&R${fullOrder.order_number.toString().padStart(2, '0')}`,
            customer_name: fullOrder.customer_name,
            new_status: newStatus,
            delivery_type: fullOrder.delivery_type,
            items: fullOrder.items,
            total: fullOrder.total,
            delivery_fee: fullOrder.delivery_fee,
            payment_method: fullOrder.payment_method,
            address: fullOrder.address,
            subtotal: itemsSubtotal,
            discount: discountVal,
            coupon_used: fullOrder.coupon_used || null,
          }
        };

        // Usa o whatsapp-router via Edge Function (evita erros de SSL/CORS)
        supabase.functions.invoke('whatsapp-router', {
          body: n8nPayload,
        }).then(({ error }) => {
          if (error) console.error('Erro ao notificar n8n:', error);
        });
      }

      if (newStatus === 'Entregue' || newStatus === 'Cliente já fez a retirada') {
        await handleOrderDelivered(userId);
        onUserUpdate();
      }
      fetchOrders();
      toast.success(`Status do pedido atualizado para "${newStatus}"`);
    }
  };


  const handleDeleteOrder = async (orderId: string) => {
    if (window.confirm('Tem certeza que deseja excluir este pedido permanentemente? Esta ação não pode ser desfeita.')) {
      const { error } = await supabase
        .from('orders')
        .delete()
        .eq('id', orderId);

      if (error) {
        toast.error('Erro ao excluir o pedido.');
        console.error('Error deleting order:', error);
      } else {
        toast.success('Pedido excluído com sucesso.');
        fetchOrders();
      }
    }
  };

  const handleOrderDelivered = async (userId: string) => {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('purchase_count')
      .eq('id', userId)
      .single();

    if (profileError || !profile) {
      console.error('Error fetching user profile for loyalty:', profileError);
      return;
    }

    let newPurchaseCount = (profile.purchase_count || 0) + 1;
    let resetPurchaseCount = false;

    if (newPurchaseCount >= 10) {
      const { data: existingCoupon, error: couponError } = await supabase
        .from('coupons')
        .select('id')
        .eq('user_id', userId)
        .eq('code', 'CLIENTE10')
        .eq('is_pending_admin_approval', true)
        .single();

      if (couponError && couponError.code !== 'PGRST116') {
        console.error('Error checking existing pending coupon:', couponError);
      }

      if (!existingCoupon) {
        const today = new Date();
        const validTo = new Date(today);
        validTo.setDate(today.getDate() + 7);

        const { error: insertCouponError } = await supabase
          .from('coupons')
          .insert({
            name: 'Cupom Fidelidade C&R Sushi',
            code: 'CLIENTE10',
            discount: 10,
            type: 'loyalty',
            valid_from: today.toISOString().split('T')[0],
            valid_to: validTo.toISOString().split('T')[0],
            active: false,
            usage_limit: 1,
            user_id: userId,
            is_pending_admin_approval: true,
          });

        if (insertCouponError) {
          console.error('Error creating loyalty coupon:', insertCouponError);
          toast.error('Erro ao gerar cupom de fidelidade.');
        } else {
          toast.success('Novo cupom de fidelidade "CLIENTE10" gerado para aprovação do admin!');
        }
      } else {
        toast('Cliente já possui um cupom CLIENTE10 pendente de aprovação.');
      }
      resetPurchaseCount = true;
      newPurchaseCount = 0;
    }

    const { error: updateProfileError } = await supabase
      .from('profiles')
      .update({ purchase_count: newPurchaseCount })
      .eq('id', userId);

    if (updateProfileError) {
      console.error('Error updating purchase count:', updateProfileError);
      toast.error('Erro ao atualizar contagem de compras do cliente.');
    } else if (!resetPurchaseCount) {
      toast.success(`Contagem de compras do cliente atualizada para ${newPurchaseCount}/10.`);
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Pedido recebido': return <Clock className="w-5 h-5" />;
      case 'Em preparação': return <Package className="w-5 h-5" />;
      case 'Pronto para entrega':
      case 'Aguardando cliente retirar o pedido': return <Package className="w-5 h-5" />;
      case 'Saiu para entrega': return <Truck className="w-5 h-5" />;
      case 'Entregue':
      case 'Cliente já fez a retirada': return <CheckCircle className="w-5 h-5" />;
      default: return <Clock className="w-5 h-5" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Pedido recebido': return 'text-blue-600 bg-blue-100';
      case 'Em preparação': return 'text-yellow-600 bg-yellow-100';
      case 'Pronto para entrega':
      case 'Aguardando cliente retirar o pedido': return 'text-orange-600 bg-orange-100';
      case 'Saiu para entrega': return 'text-purple-600 bg-purple-100';
      case 'Entregue':
      case 'Cliente já fez a retirada': return 'text-green-600 bg-green-100';
      default: return 'text-gray-600 bg-gray-100';
    }
  };

  if (loading) {
    return <div>Carregando pedidos...</div>;
  }

  const completedStatuses = ['Entregue', 'Cliente já fez a retirada'];
  const activeOrders = orders.filter(order => !completedStatuses.includes(order.status));
  const finishedOrders = orders.filter(order => completedStatuses.includes(order.status));

  const activeOrdersCount = activeOrders.length;
  const combinedOrders = [...activeOrders, ...finishedOrders];
  const totalPages = Math.ceil(combinedOrders.length / itemsPerPage);
  
  // Garantir que a página atual nunca fique fora dos limites
  const safeCurrentPage = Math.min(currentPage, Math.max(1, totalPages));
  const paginatedOrders = combinedOrders.slice((safeCurrentPage - 1) * itemsPerPage, safeCurrentPage * itemsPerPage);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gestão de Pedidos</h1>
          {onlineCount > 0 && (
            <div className="mt-2 bg-green-50 text-green-700 border border-green-200 font-bold px-3 py-1 rounded-full text-xs flex items-center shadow-sm animate-pulse w-fit transition-all">
              <span className="w-2 h-2 bg-green-500 rounded-full mr-2"></span>
              <span>{onlineCount} {onlineCount === 1 ? 'cliente online' : 'clientes online'}</span>
            </div>
          )}
        </div>
        <div className="bg-red-600 text-white font-bold px-3 py-1 rounded-full text-sm flex items-center h-fit">
          <span>{activeOrdersCount}</span>
          <span className="ml-1.5">{activeOrdersCount === 1 ? 'pedido ativo' : 'pedidos ativos'}</span>
        </div>
      </div>

      {orders.length === 0 && !loading ? (
        <div className="bg-white rounded-lg shadow-sm p-12 text-center">
          <Package className="w-16 h-16 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-gray-900">Nenhum pedido encontrado</h3>
          <p className="text-gray-600">Aguardando novos pedidos de clientes.</p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6">
            {paginatedOrders.map((order, index) => {
              const isCompleted = completedStatuses.includes(order.status);
              
              // Usar o globalIndex para que o separador de Pedidos Finalizados continue 100% correto
              const globalIndex = (safeCurrentPage - 1) * itemsPerPage + index;
              const previousOrder = globalIndex > 0 ? combinedOrders[globalIndex - 1] : null;
              const previousIsCompleted = previousOrder ? completedStatuses.includes(previousOrder.status) : false;
              const showSeparator = isCompleted && !previousIsCompleted;
              const steps = order.delivery_type === 'delivery' ? getDeliverySteps() : getPickupSteps();

              const itemsSubtotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
              const deliveryFeeVal = order.delivery_fee || 0;
              const changeCreditUsed = Number(order.change_credit_used ?? 0);
              const discountVal = Math.max(0, itemsSubtotal + deliveryFeeVal - order.total - changeCreditUsed);

              return (
                <React.Fragment key={order.id}>
                  {showSeparator && (
                    <div className="relative py-2">
                      <div className="absolute inset-0 flex items-center" aria-hidden="true">
                        <div className="w-full border-t border-gray-300" />
                      </div>
                      <div className="relative flex justify-center">
                        <span className="bg-gray-50 px-3 text-sm font-semibold text-gray-500 font-semibold uppercase tracking-wider">
                          Pedidos Finalizados
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="bg-white rounded-lg shadow-sm border">
                    <div className="p-6 border-b">
                      <div className="flex items-start justify-between mb-4">
                        <div>
                          <h3 className="text-lg font-semibold text-gray-900">Pedido #C&R{order.order_number.toString().padStart(2, '0')}</h3>
                          <p className="text-sm text-gray-600">{order.customer_name} • {order.customer_phone}</p>
                          {order.coupon_used && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              <span className="inline-flex items-center gap-1 bg-red-50 border border-red-200 text-red-700 px-2.5 py-0.5 rounded-full text-xs font-bold shadow-sm">
                                🎟️ Cupom: {order.coupon_used}
                              </span>
                              {discountVal > 0.01 && (
                                <span className="inline-flex items-center gap-1 bg-green-50 border border-green-200 text-green-700 px-2.5 py-0.5 rounded-full text-xs font-bold shadow-sm">
                                  💰 Desconto: -R$ {discountVal.toFixed(2)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <p className="text-lg font-bold text-green-600">R$ {order.total.toFixed(2)}</p>
                            <p className="text-sm text-gray-600">{order.delivery_type === 'delivery' ? 'Delivery' : 'Retirada'}</p>
                          </div>
                          <button
                            onClick={() => handleDeleteOrder(order.id)}
                            className="text-gray-400 hover:text-red-600 p-2 rounded-full hover:bg-red-50 transition-colors"
                            title="Excluir Pedido Permanentemente"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <h4 className="font-medium text-gray-900 mb-2">Itens do Pedido</h4>
                          <div className="space-y-1">
                            {order.items.map((item, idx) => (
                              <div key={idx}>
                                <p className="text-sm text-gray-600">
                                  {item.quantity}x {item.name} - R$ {(item.price * item.quantity).toFixed(2)}
                                </p>
                                {item.observations && (
                                  <p className="text-xs text-red-600 ml-4 mt-0.5">
                                    Obs: {item.observations}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                          
                          {/* Detalhamento financeiro e cupom de desconto */}
                          <div className="mt-4 pt-3 border-t border-dashed space-y-1 text-xs text-gray-500">
                            <div className="flex justify-between">
                              <span>Subtotal:</span>
                              <span>R$ {itemsSubtotal.toFixed(2)}</span>
                            </div>
                            {deliveryFeeVal > 0 && (
                              <div className="flex justify-between">
                                <span>Taxa de Entrega:</span>
                                <span>R$ {deliveryFeeVal.toFixed(2)}</span>
                              </div>
                            )}
                            {order.coupon_used && discountVal > 0.01 && (
                              <div className="flex justify-between text-red-600 font-medium">
                                <span>Cupom ({order.coupon_used}):</span>
                                <span>- R$ {discountVal.toFixed(2)}</span>
                              </div>
                            )}
                            {changeCreditUsed > 0 && (
                              <div className="flex justify-between gap-2 font-medium text-green-700">
                                <span>Crédito de troco anterior:</span>
                                <span>− {changeCreditUsed.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                              </div>
                            )}
                            <div className="flex justify-between font-bold text-gray-800 pt-1 border-t">
                              <span>{changeCreditUsed > 0 ? 'Total a cobrar:' : 'Total Geral:'}</span>
                              <span>R$ {order.total.toFixed(2)}</span>
                            </div>
                          </div>
                        </div>
                        <div>
                          <h4 className="font-medium text-gray-900 mb-2">Detalhes</h4>
                          <div className="space-y-1">
                            <p className="text-sm text-gray-600">
                              <strong>Pagamento:</strong> {changeCreditUsed > 0 && Number(order.total) === 0
                                ? 'Pago com saldo de troco' : order.payment_method}
                              {order.change_for && order.change_for > order.total && (
                                <span className="text-blue-600 font-semibold"> (Troco para R$ {order.change_for.toFixed(2)}, levar R$ {(order.change_for - order.total).toFixed(2)})</span>
                              )}
                            </p>
                            {order.address && (<p className="text-sm text-gray-600"><strong>Endereço:</strong> {order.address}</p>)}
                            <p className="text-sm text-gray-600"><strong>Pedido em:</strong> {new Date(order.created_at).toLocaleDateString('pt-BR')} às {new Date(order.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
                            {order.coupon_used && (
                              <p className="text-sm text-red-600 font-semibold">
                                <strong>Cupom Usado:</strong> {order.coupon_used}
                              </p>
                            )}
                            {discountVal > 0.01 && (
                              <p className="text-sm text-green-700 font-semibold">
                                <strong>Valor do Desconto:</strong> R$ {discountVal.toFixed(2)}
                              </p>
                            )}
                            {order.sushi_egg_delivery_day && (
                              <div className="mt-2 inline-flex items-center gap-1.5 bg-orange-100 border border-orange-300 text-orange-800 px-3 py-1.5 rounded-lg">
                                <span className="text-base">📅</span>
                                <span className="text-sm font-bold">Entrega Ovos de Sushi: {order.sushi_egg_delivery_day}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h4 className="font-medium text-gray-900">Status do Pedido</h4>
                        <div className={`inline-flex items-center px-2 py-1 rounded-full text-sm font-medium ${getStatusColor(order.status)}`}>
                          {getStatusIcon(order.status)}
                          <span className="ml-1">{order.status}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {steps.map((step) => {
                          const currentIndex = steps.indexOf(order.status);
                          const isStepCompleted = steps.indexOf(step) < currentIndex;
                          const isStepActive = steps.indexOf(step) === currentIndex;
                          return (
                            <button
                              key={step}
                              onClick={() => updateOrderStatus(order.id, step, order.user_id)}
                              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${isStepActive && (step === 'Entregue' || step === 'Cliente já fez a retirada')
                                ? 'bg-green-600 text-white'
                                : isStepActive
                                  ? 'bg-red-600 text-white'
                                  : isStepCompleted
                                    ? 'bg-green-100 text-green-800'
                                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                }`}
                            >
                              {step}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>

          {/* Sistema de Paginação Premium */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-6 border-t mt-8 bg-white p-4 rounded-lg shadow-sm border">
              <span className="text-sm text-gray-600">
                Mostrando pedidos <strong>{Math.min(combinedOrders.length, (safeCurrentPage - 1) * itemsPerPage + 1)}</strong> a{' '}
                <strong>{Math.min(combinedOrders.length, safeCurrentPage * itemsPerPage)}</strong> de{' '}
                <strong>{combinedOrders.length}</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setCurrentPage(prev => Math.max(1, prev - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={safeCurrentPage === 1}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-gray-50 text-gray-700 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed transition-all border border-gray-200"
                >
                  Anterior
                </button>
                
                <div className="hidden sm:flex items-center gap-1.5">
                  {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(page => {
                    if (page === 1 || page === totalPages || Math.abs(page - safeCurrentPage) <= 1) {
                      return (
                        <button
                          key={page}
                          onClick={() => {
                            setCurrentPage(page);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className={`w-9 h-9 text-sm font-bold rounded-lg transition-all border flex items-center justify-center ${
                            safeCurrentPage === page
                              ? 'bg-red-600 border-red-600 text-white shadow-sm'
                              : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          {page}
                        </button>
                      );
                    }
                    
                    if (page === 2 || page === totalPages - 1) {
                      return <span key={page} className="px-1 text-gray-400 font-medium">...</span>;
                    }
                    
                    return null;
                  })}
                </div>
                
                <span className="sm:hidden text-sm font-semibold text-gray-700">
                  {safeCurrentPage} de {totalPages}
                </span>

                <button
                  onClick={() => {
                    setCurrentPage(prev => Math.min(totalPages, prev + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={safeCurrentPage === totalPages}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-gray-50 text-gray-700 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed transition-all border border-gray-200"
                >
                  Próximo
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
