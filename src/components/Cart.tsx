import React, { useState, useEffect, useRef } from 'react';
import { X, Plus, Minus, CreditCard, Smartphone, DollarSign, Gift, ExternalLink, Copy, Heart } from 'lucide-react';
import { CartItem, Order, User, Coupon } from '../types';
import { useTheme } from '../contexts/theme-context';
import { supabase } from '../integrations/supabase/client';
import toast from 'react-hot-toast';
import { withRetry, withTimeout, TIMEOUT_MS } from '../hooks/useQuery';
import { PixInstructionsModal } from './PixInstructionsModal';
import { PixReturnConfirmationModal } from './PixReturnConfirmationModal';
import { sendWhatsappNotification } from '../utils/whatsapp';
import { getCartItemKey } from '../utils/cart';
import { orderProtectionEnabled, protectedOrders } from '../utils/protectedOrderSubmission';
import type { OrderPayload } from '../utils/orderSubmission';
import { orderQuoteEnabled, prepareOrderQuote, type OrderQuote } from '../utils/orderQuote';

const renderBoldText = (text: string) => {
  if (!text) return null;
  const parts = text.split('**');
  return parts.map((part, index) => {
    if (index % 2 === 1) {
      return <strong key={index} className="font-extrabold text-yellow-500 dark:text-yellow-400">{part}</strong>;
    }
    return part;
  });
};

interface CartProps {
  items: CartItem[];
  onClose: () => void;
  onUpdateQuantity: (itemKey: string, quantity: number) => void;
  onRemoveItem: (itemKey: string) => void;
  onOrderCreated: (order: Order) => void;
  user: User | null;
  isStoreOpen: boolean;
  canPlaceOrder: boolean;
  hasAfterHoursAccess: boolean;
  isMercadoPagoReturnFlow: boolean;
  isPixReturnFlow: boolean;
  isValentineThemeActive?: boolean; // Nova prop
  selectedCity?: string;
  deliveryFee?: number;
  comandatubaDeliveryFee?: number;
  pixKey?: string;
  mercadoPagoLink?: string;
  worldCupPopupSettings?: {
    checkoutWarning?: string;
  };
}

export const Cart: React.FC<CartProps> = ({
  items,
  onClose,
  onUpdateQuantity,
  onRemoveItem,
  onOrderCreated,
  user,
  isStoreOpen,
  canPlaceOrder,
  hasAfterHoursAccess,
  isMercadoPagoReturnFlow,
  isPixReturnFlow,
  isValentineThemeActive = false, // Nova prop
  selectedCity = '',
  deliveryFee: deliveryFeeValue = 3.00,
  comandatubaDeliveryFee: comandatubaDeliveryFeeValue = 8.00,
  pixKey: pixKeyValue = '',
  mercadoPagoLink = 'https://link.mercadopago.com.br/sushicr',
  worldCupPopupSettings,
}) => {
  const { isWorldCupMode } = useTheme();
  const quoteFlowEnabled = orderQuoteEnabled && orderProtectionEnabled;
  const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup'>(() => {
    return localStorage.getItem('cartDeliveryType') as 'delivery' | 'pickup' || 'delivery';
  });
  const [paymentMethod, setPaymentMethod] = useState<'pix' | 'card' | 'cash' | null>(null);
  const [address, setAddress] = useState(() => localStorage.getItem('cartAddress') || '');
  const [couponCode, setCouponCode] = useState(() => localStorage.getItem('cartCouponCode') || '');
  const [appliedCoupon, setAppliedCoupon] = useState<{ id: string; code: string; discount: number } | null>(() => {
    const savedCoupon = localStorage.getItem('cartAppliedCoupon');
    return savedCoupon ? JSON.parse(savedCoupon) : null;
  });
  const [loadingCoupon, setLoadingCoupon] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const quoteStorageKey = user?.id ? `cr-sushi:active-quote:${user.id}` : null;
  const [activeQuote, setActiveQuote] = useState<OrderQuote | null>(() => {
    if (!quoteFlowEnabled || !user?.id) return null;
    try {
      const saved = JSON.parse(localStorage.getItem(`cr-sushi:active-quote:${user.id}`) || 'null');
      return saved?.user_id === user.id ? saved : null;
    } catch { return null; }
  });
  const [isPreparingQuote, setIsPreparingQuote] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeUserRef = useRef(user?.id);
  activeUserRef.current = user?.id;
  const [hasPendingOrder, setHasPendingOrder] = useState(() => orderProtectionEnabled && !!user && protectedOrders.hasPending(user.id));
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    submittingRef.current = false;
    setIsSubmitting(false);
    const refreshPending = () => setHasPendingOrder(orderProtectionEnabled && !!user?.id && protectedOrders.hasPending(user.id));
    refreshPending();
    window.addEventListener('storage', refreshPending);
    return () => window.removeEventListener('storage', refreshPending);
  }, [user?.id]);
  const [firstAvailableCoupon, setFirstAvailableCoupon] = useState<Coupon | null>(null);
  const couponInputRef = useRef<HTMLInputElement>(null);
  const [showMercadoPagoWarning, setShowMercadoPagoWarning] = useState(false);
  const [isMercadoPagoAcknowledged, setIsMercadoPagoAcknowledged] = useState(() => {
    return JSON.parse(localStorage.getItem('hasSeenMercadoPagoWarning') || 'false');
  });
  const [showPixInstructions, setShowPixInstructions] = useState(false);
  const [hasSeenPixInstructions, setHasSeenPixInstructions] = useState(() => {
    return JSON.parse(localStorage.getItem('hasSeenPixInstructions') || 'false');
  });
  const [pixPaymentInitiated, setPixPaymentInitiated] = useState(() => JSON.parse(localStorage.getItem('pixPaymentInitiated') || 'false'));
  const [showPixReturnConfirmation, setShowPixReturnConfirmation] = useState(false);
  const [hasAcknowledgedPixReturnConfirmation, setHasAcknowledgedPixReturnConfirmation] = useState(() => JSON.parse(localStorage.getItem('hasAcknowledgedPixReturnConfirmation') || 'false'));
  const [showValentineWarning, setShowValentineWarning] = useState(false);
  const [isValentineWarningAcknowledged, setIsValentineWarningAcknowledged] = useState(false);
  const [showWorldCupWarning, setShowWorldCupWarning] = useState(false);
  const [isWorldCupWarningAcknowledged, setIsWorldCupWarningAcknowledged] = useState(false);

  // Novos estados para o troco
  const [needsChange, setNeedsChange] = useState<boolean | null>(null);
  const [changeForAmount, setChangeForAmount] = useState<string>('');
  const cashOptionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (paymentMethod === 'cash') {
      setTimeout(() => {
        cashOptionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 100);
    }
  }, [paymentMethod]);

  // Estado para dia de entrega dos Ovos de Sushi
  const [sushiEggDeliveryDay, setSushiEggDeliveryDay] = useState<'Sábado' | 'Domingo' | null>(null);

  // Detecta se há itens da categoria Ovos de Sushi no carrinho
  const hasOvosDesSushi = items.some(item => item.product.category === 'Ovos de Sushi');

  const isAwaitingPixPayment = paymentMethod === 'pix' && pixPaymentInitiated && !hasAcknowledgedPixReturnConfirmation;
  // Permite retomar o pedido iniciado fora do app mesmo se a loja fechar nesse intervalo.
  // Estes indicadores preservam o fluxo existente; não são confirmação bancária.
  const hasExternalPaymentInProgress =
    (paymentMethod === 'card' && isMercadoPagoAcknowledged) ||
    (paymentMethod === 'pix' && pixPaymentInitiated);
  const canFinishOrder = canPlaceOrder || hasExternalPaymentInProgress;

  // Add/remove cart-open class to body and html to hide scrollbar
  useEffect(() => {
    document.documentElement.classList.add('cart-open');
    document.body.classList.add('cart-open');
    return () => {
      document.documentElement.classList.remove('cart-open');
      document.body.classList.remove('cart-open');
    };
  }, []);

  useEffect(() => {
    if (isMercadoPagoReturnFlow) {
      setPaymentMethod('card');
    } else if (isPixReturnFlow) {
      setPaymentMethod('pix');
    }
  }, [isMercadoPagoReturnFlow, isPixReturnFlow]);

  useEffect(() => {
    localStorage.setItem('cartDeliveryType', deliveryType);
    localStorage.setItem('cartAddress', address);
    localStorage.setItem('cartCouponCode', couponCode);
    localStorage.setItem('cartAppliedCoupon', JSON.stringify(appliedCoupon));
  }, [deliveryType, address, couponCode, appliedCoupon]);

  // Limpa o cupom caso o carrinho fique vazio (evita que persista entre sessões)
  useEffect(() => {
    if (items.length === 0) {
      setAppliedCoupon(null);
      setCouponCode('');
      localStorage.removeItem('cartAppliedCoupon');
      localStorage.removeItem('cartCouponCode');
    }
  }, [items.length]);

  useEffect(() => {
    const handleStorageChange = () => {
      setIsMercadoPagoAcknowledged(JSON.parse(localStorage.getItem('hasSeenMercadoPagoWarning') || 'false'));
      setHasSeenPixInstructions(JSON.parse(localStorage.getItem('hasSeenPixInstructions') || 'false'));
      setPixPaymentInitiated(JSON.parse(localStorage.getItem('pixPaymentInitiated') || 'false'));
      setHasAcknowledgedPixReturnConfirmation(JSON.parse(localStorage.getItem('hasAcknowledgedPixReturnConfirmation') || 'false'));
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  useEffect(() => {
    const pixInitiated = JSON.parse(localStorage.getItem('pixPaymentInitiated') || 'false');
    const pixAcknowledged = JSON.parse(localStorage.getItem('hasAcknowledgedPixReturnConfirmation') || 'false');
    if (pixInitiated && !pixAcknowledged) {
      setShowPixReturnConfirmation(true);
    }
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const pixInitiated = JSON.parse(localStorage.getItem('pixPaymentInitiated') || 'false');
        const pixAcknowledged = JSON.parse(localStorage.getItem('hasAcknowledgedPixReturnConfirmation') || 'false');
        if (pixInitiated && !pixAcknowledged) {
          setShowPixReturnConfirmation(true);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);


  useEffect(() => {
    const checkAvailableCoupons = async () => {
      if (!user?.id) {
        setFirstAvailableCoupon(null);
        return;
      }
      let couponsData = null;
      try {
        couponsData = await withRetry(() =>
          withTimeout(
            supabase
              .from('coupons')
              .select('*')
              .or(`user_id.eq.${user.id},user_id.is.null`)
              .eq('active', true)
              .eq('is_pending_admin_approval', false)
              .then(({ data, error }) => {
                if (error) throw error;
                return data;
              }),
            TIMEOUT_MS
          )
        );
      } catch (error) {
        console.error('Error fetching coupons:', error);
      }

      if (!couponsData) {
        setFirstAvailableCoupon(null);
        return;
      }
      const today = new Date();
      const availableCoupons = (couponsData || []).filter((coupon: Coupon) => {
        const validFrom = new Date(coupon.valid_from);
        const validTo = new Date(coupon.valid_to);
        validTo.setHours(23, 59, 59, 999);
        const isCurrentlyValid = today >= validFrom && today <= validTo;
        const hasUsagesLeft = coupon.usage_limit === null || coupon.usage_limit === undefined || coupon.usage_count < coupon.usage_limit;
        if (coupon.user_id && coupon.user_id !== user.id) return false;
        if ((coupon.type === 'birthday' || coupon.type === 'loyalty') && !coupon.user_id) return false;
        return isCurrentlyValid && hasUsagesLeft;
      });

      availableCoupons.sort((a: Coupon, b: Coupon) => {
        if (a.user_id && !b.user_id) return -1;
        if (!a.user_id && b.user_id) return 1;
        return b.discount - a.discount;
      });

      setFirstAvailableCoupon(availableCoupons.length > 0 ? availableCoupons[0] : null);
    };
    checkAvailableCoupons();
  }, [user?.id]);

  const browserSubtotal = items.reduce((sum, item) => sum + (item.product.price * item.quantity), 0);
  const isComandatuba = selectedCity ? selectedCity.toLowerCase().includes('comandatuba') : false;
  const currentFeeValue = isComandatuba ? comandatubaDeliveryFeeValue : deliveryFeeValue;
  const isFreeDelivery = isValentineThemeActive && !isComandatuba;
  const browserDeliveryFee = (deliveryType === 'delivery' && !isFreeDelivery) ? currentFeeValue : 0;
  const browserDiscount = appliedCoupon ? (browserSubtotal * appliedCoupon.discount / 100) : 0;
  const quotedValues = activeQuote?.user_id === user?.id && activeQuote?.payment_method === paymentMethod ? activeQuote : null;
  const subtotal = quotedValues ? Number(quotedValues.subtotal) : browserSubtotal;
  const deliveryFee = quotedValues ? Number(quotedValues.delivery_fee) : browserDeliveryFee;
  const discount = quotedValues ? Number(quotedValues.discount_amount) : browserDiscount;
  const total = quotedValues ? Number(quotedValues.total) : browserSubtotal + browserDeliveryFee - browserDiscount;
  const customerId = user?.id;
  const [registeredCredit, setRegisteredCredit] = useState<{ customerId: string; cents: number } | null>(null);

  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    const loadCredit = async () => {
      const { data, error } = await supabase.rpc('get_my_registered_change_credit')
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      const cents = Number(data);
      setRegisteredCredit(!error && Number.isSafeInteger(cents) && cents > 0
        ? { customerId, cents }
        : null);
    };
    void loadCredit();
    return () => controller.abort();
  }, [customerId]);

  const changeCredit = registeredCredit && registeredCredit.customerId === customerId
    ? registeredCredit.cents / 100
    : 0;
  const totalCents = Math.max(0, Math.round(total * 100));
  const previewDiscountCents = quotedValues
    ? Math.round(Number(quotedValues.change_credit_used ?? 0) * 100)
    : quoteFlowEnabled ? Math.min(Math.round(changeCredit * 100), totalCents) : 0;
  const payableCents = quotedValues ? totalCents : totalCents - previewDiscountCents;
  const coveredByCredit = quoteFlowEnabled && !hasExternalPaymentInProgress &&
    previewDiscountCents > 0 && payableCents === 0;
  const paymentChoice = coveredByCredit ? (quotedValues?.payment_method ?? 'cash') : paymentMethod;
  const formatReais = (cents: number) => (cents / 100).toLocaleString('pt-BR', {
    style: 'currency', currency: 'BRL',
  });

  const rememberQuote = (quote: OrderQuote) => {
    setActiveQuote(quote);
    if (quoteStorageKey) localStorage.setItem(quoteStorageKey, JSON.stringify(quote));
  };

  const ensureQuote = async (method: 'pix' | 'card' | 'cash') => {
    if (!quoteFlowEnabled) return null;
    if (activeQuote?.user_id === user?.id && activeQuote?.payment_method === method) {
      if (Date.parse(activeQuote.expires_at) > Date.now()) return activeQuote;
      if (hasExternalPaymentInProgress && Number(activeQuote.change_credit_used ?? 0) > 0) {
        throw new Error('A cotação expirou. Se já pagou, fale com a loja antes de tentar novamente.');
      }
    }
    if (!user) throw new Error('Você precisa fazer login para continuar.');
    setIsPreparingQuote(true);
    try {
      const quote = await prepareOrderQuote({
        requestId: crypto.randomUUID(), items, deliveryType, paymentMethod: method,
        cityName: selectedCity, couponId: appliedCoupon?.id,
      });
      rememberQuote(quote);
      return quote;
    } finally { setIsPreparingQuote(false); }
  };

  const clearPixFlags = () => {
    setPixPaymentInitiated(false);
    setHasAcknowledgedPixReturnConfirmation(false);
    localStorage.removeItem('pixPaymentInitiated');
    localStorage.removeItem('hasAcknowledgedPixReturnConfirmation');
    localStorage.removeItem('isPixReturnFlow');
  };

  const handleApplyCoupon = async (codeToApply?: string) => {
    if (isMercadoPagoReturnFlow) {
      toast.error('Finalize seu pedido atual antes de aplicar cupons.');
      return;
    }
    const code = codeToApply || couponCode;
    if (!user) {
      toast.error('Você precisa fazer login para aplicar cupons de desconto.');
      return;
    }
    if (!code.trim()) {
      toast.error('Por favor, insira um código de cupom.');
      return;
    }
    setLoadingCoupon(true);
    setAppliedCoupon(null);
    const { data, error } = await supabase
      .from('coupons')
      .select('*')
      .eq('code', code.toUpperCase())
      .eq('active', true)
      .eq('is_pending_admin_approval', false)
      .or(`user_id.is.null,user_id.eq.${user.id}`)
      .single();
    setLoadingCoupon(false);
    if (error || !data) {
      toast.error('Cupom inválido, inativo ou não aplicável a você.');
      return;
    }
    const coupon: Coupon = data;
    const today = new Date();
    const validFrom = new Date(coupon.valid_from);
    const validTo = new Date(coupon.valid_to);
    validTo.setHours(23, 59, 59, 999);
    if (today < validFrom || today > validTo) {
      toast.error('Cupom expirado ou ainda não é válido.');
      return;
    }
    if (coupon.usage_limit !== null && coupon.usage_limit !== undefined && coupon.usage_count >= coupon.usage_limit) {
      toast.error('Este cupom atingiu o limite de usos.');
      return;
    }
    if (coupon.user_id && coupon.user_id !== user.id) {
      toast.error('Este cupom não é seu.');
      return;
    }
    setAppliedCoupon({ id: coupon.id, code: coupon.code, discount: coupon.discount });
    setCouponCode(code);
    toast.success('Cupom aplicado com sucesso!');
  };

  const completeOrder = (formattedOrder: Order) => {
    onOrderCreated(formattedOrder);
    onClose();
    setIsSubmitting(false);
    localStorage.removeItem('hasSeenMercadoPagoWarning');
    localStorage.removeItem('isMercadoPagoReturnFlow');
    localStorage.removeItem('hasSeenPixInstructions');
    localStorage.removeItem('cartPaymentMethod');
    localStorage.removeItem('cartAppliedCoupon');
    localStorage.removeItem('cartCouponCode');
    if (quoteStorageKey) localStorage.removeItem(quoteStorageKey);
    setActiveQuote(null);
    clearPixFlags();
    setIsMercadoPagoAcknowledged(false);
    setHasSeenPixInstructions(false);
    toast.success('Pedido finalizado com sucesso!');
  };

  const finishProtectedOrder = async (userId: string, payload?: OrderPayload, quoteId?: string) => {
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const operation = protectedOrders.send(userId, payload, appliedCoupon?.id ?? null, quoteId);
      setHasPendingOrder(protectedOrders.hasPending(userId));
      const order = await operation;
      // Não altera a sacola de outra conta nem a tela de um componente já fechado.
      if (!mountedRef.current || activeUserRef.current !== userId) return;
      completeOrder(order);
      protectedOrders.acknowledge(userId, order.clientRequestId);
    } catch (error) {
      console.error('Erro ao confirmar a tentativa de pedido:', error);
      if (mountedRef.current && activeUserRef.current === userId) {
        const failure = error && typeof error === 'object' && 'code' in error
          ? error as { code: unknown; message?: unknown }
          : null;
        if (failure && typeof failure.code === 'string' && /^[A-Z0-9]{5}$/.test(failure.code)) {
          const message = typeof failure.message === 'string' ? failure.message : '';
          const reason = message.includes('Quote expired')
            ? 'A cotação expirou. Fale com a loja para recuperar este pedido.'
            : message.includes('Crédito de troco insuficiente')
              ? 'O saldo de troco mudou. Fale com a loja para recuperar este pedido.'
              : 'O banco não confirmou o pedido. Informe o código à loja.';
          toast.error(`${reason} Código: ${failure.code}. Não repita o pagamento.`);
        } else {
          toast.error('Não conseguimos confirmar a resposta. Verifique o pedido anterior antes de fazer outro. Não repita o pagamento.');
        }
      }
    } finally {
      if (mountedRef.current && activeUserRef.current === userId) {
        submittingRef.current = false;
        setIsSubmitting(false);
        setHasPendingOrder(protectedOrders.hasPending(userId));
      }
    }
  };

  const handleFinishOrder = async () => {
    if (submittingRef.current || isSubmitting) return;
    // Recuperação usa os dados da tentativa persistida, mesmo após fechar a loja,
    // alterar a sacola ou voltar do pagamento. Não inicia outra cobrança/aviso.
    if (orderProtectionEnabled && user && protectedOrders.hasPending(user.id)) {
      await finishProtectedOrder(user.id);
      return;
    }
    if (!canFinishOrder) {
      toast.error('Desculpe, não é possível finalizar o pedido no momento.');
      return;
    }
    if (!user) {
      toast.error('Você precisa fazer login para finalizar o pedido.');
      return;
    }
    if (items.length === 0) return;
    if (deliveryType === 'delivery' && !address.trim()) {
      toast.error('Por favor, informe o endereço para entrega');
      return;
    }
    if (!paymentChoice) {
      toast.error('Por favor, selecione uma forma de pagamento.');
      return;
    }
    if (!coveredByCredit && paymentMethod === 'cash' && needsChange === null) {
      toast.error('escolha a opção de troco');
      return;
    }
    if (!coveredByCredit && paymentMethod === 'cash' && needsChange === true && (!changeForAmount || parseFloat(changeForAmount) < payableCents / 100)) {
      toast.error('Por favor, insira um valor para o troco que seja maior que o total do pedido.');
      return;
    }
    if (hasOvosDesSushi && !sushiEggDeliveryDay) {
      toast.error('🍣 Escolha o dia de entrega dos Ovos de Sushi: Sábado ou Domingo.');
      return;
    }

    // [COPA] Aviso de agendamento ativo apenas para a rota de Comandatuba
    if (isComandatuba && isWorldCupMode && !isWorldCupWarningAcknowledged) {
      setShowWorldCupWarning(true);
      return;
    }

    // Intercepta para o aviso de Dia dos Namorados (Agendamento Sexta-Feira)
    if (isValentineThemeActive && !isValentineWarningAcknowledged) {
      setShowValentineWarning(true);
      return;
    }

    if (!coveredByCredit && paymentMethod === 'pix' && isAwaitingPixPayment) {
      toast.error('Vá até o seu banco, pague o valor do pedido e volte para finalizar.');
      return;
    }
    if (!coveredByCredit && paymentMethod === 'pix' && (!pixKeyValue || !hasSeenPixInstructions)) {
      toast.error('Por favor, siga as instruções de pagamento PIX antes de finalizar.');
      return;
    }
    if (!coveredByCredit && paymentMethod === 'card') {
      const acknowledged = JSON.parse(localStorage.getItem('hasSeenMercadoPagoWarning') || 'false');
      if (!acknowledged) {
        setShowMercadoPagoWarning(true);
        return;
      }
    }
    let quote: OrderQuote | null = null;
    try {
      quote = await ensureQuote(paymentChoice);
      if (quote && Math.round(Number(quote.total) * 100) !== payableCents && !coveredByCredit) {
        toast.error('O valor mudou. Confira o novo total antes de finalizar.');
        return;
      }
      if (coveredByCredit && Number(quote?.total) !== 0) {
        toast.error('O saldo mudou. Confira o novo total e escolha como pagar.');
        setPaymentMethod('cash');
        return;
      }
    } catch (error) {
      console.error('Erro ao preparar cotação:', error);
      toast.error(error instanceof Error ? error.message : 'Não foi possível confirmar os valores. Nenhum pagamento foi aberto.');
      return;
    }
    setIsSubmitting(true);
    const orderPayload: OrderPayload = {
      user_id: user.id,
      items: items.map(item => ({
        product_id: item.product.id,
        name: item.product.name,
        quantity: item.quantity,
        price: item.product.price,
        observations: item.observations
      })),
      total: quote ? Number(quote.total) : total,
      delivery_fee: quote ? Number(quote.delivery_fee) : deliveryFee,
      delivery_type: deliveryType,
      payment_method: paymentChoice,
      address: deliveryType === 'delivery' ? address : null,
      status: 'Pedido recebido',
      customer_name: user.name,
      customer_phone: user.phone,
      coupon_used: appliedCoupon?.code,
      change_for: (!coveredByCredit && paymentMethod === 'cash' && needsChange && parseFloat(changeForAmount) > 0) ? parseFloat(changeForAmount) : null,
      sushi_egg_delivery_day: hasOvosDesSushi ? sushiEggDeliveryDay : null,
    };
    if (orderProtectionEnabled) {
      await finishProtectedOrder(user.id, orderPayload, quote?.id);
      return;
    }
    // Adicionando timeout para evitar travamento na criação do pedido
    let newOrder, error;

    try {
      const result = await Promise.race([
        supabase
          .from('orders')
          .insert(orderPayload)
          .select('*, order_number')
          .single(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Timeout')), 60000)
        )
      ]);

      newOrder = result.data;
      error = result.error;
    } catch (err) {
      console.error('Error creating order (timeout):', err);
      toast.error('O servidor demorou para responder. Tente novamente em alguns instantes.');
      setIsSubmitting(false);
      return;
    }

    if (error) {
      console.error('Error creating order:', error);
      toast.error('Ocorreu um erro ao finalizar seu pedido. Tente novamente.');
      setIsSubmitting(false);
      return;
    }
    if (appliedCoupon) {
      const { error: rpcError } = await supabase.rpc('increment_coupon_usage', { p_coupon_id: appliedCoupon.id });
      if (rpcError) {
        console.error('Error incrementing coupon usage:', rpcError);
      }
    }
    const formattedOrder: Order = {
      id: newOrder.id,
      orderNumber: newOrder.order_number,
      items: items,
      total: newOrder.total,
      deliveryFee: newOrder.delivery_fee,
      deliveryType: newOrder.delivery_type,
      paymentMethod: newOrder.payment_method as 'pix' | 'card' | 'cash',
      address: newOrder.address,
      status: newOrder.status,
      customerName: newOrder.customer_name,
      customerPhone: newOrder.customer_phone,
      createdAt: newOrder.created_at,
      couponUsed: newOrder.coupon_used,
      changeFor: newOrder.change_for,
      sushi_egg_delivery_day: newOrder.sushi_egg_delivery_day,
    };

    // Enviar notificação sem bloquear o fluxo principal por muito tempo
    try {
      await Promise.race([
        sendWhatsappNotification(formattedOrder),
        new Promise(resolve => setTimeout(resolve, 5000)) // Timeout de 5s para notificação
      ]);
    } catch (err) {
      console.error('Erro ou timeout no envio do WhatsApp:', err);
    }

    completeOrder(formattedOrder);
  };

  const handleMercadoPagoConfirm = async () => {
    // Mantém o gesto do clique para o bloqueador de pop-ups enquanto a cotação responde.
    const paymentWindow = quoteFlowEnabled ? window.open('', '_blank') : null;
    try {
      const quote = await ensureQuote('card');
      const amountToPay = Number(quote?.total ?? total);
      if (Math.round(amountToPay * 100) !== payableCents) {
        paymentWindow?.close();
        toast.error('O valor mudou. Confira o novo total antes de abrir o Mercado Pago.');
        return;
      }
      if (!Number.isFinite(amountToPay) || amountToPay <= 0) {
        paymentWindow?.close();
        toast.error('Não há um valor válido para cobrar no cartão.');
        return;
      }
    } catch (error) {
      paymentWindow?.close();
      console.error('Erro ao preparar cotação do cartão:', error);
      toast.error(error instanceof Error ? error.message : 'Não foi possível confirmar os valores. O Mercado Pago não foi aberto.');
      return;
    }
    setShowMercadoPagoWarning(false);
    localStorage.setItem('hasSeenMercadoPagoWarning', 'true');
    setIsMercadoPagoAcknowledged(true);
    localStorage.setItem('isMercadoPagoReturnFlow', 'true');
    if (paymentWindow) paymentWindow.location.href = mercadoPagoLink;
    else window.open(mercadoPagoLink, '_blank');
  };

  const handlePixSelection = async () => {
    setPaymentMethod('pix');
    localStorage.removeItem('hasSeenMercadoPagoWarning');
    setIsMercadoPagoAcknowledged(false);
    if (hasSeenPixInstructions) return;
    try {
      const quote = await ensureQuote('pix');
      if (quote && Number(quote.total) === 0) return;
      setShowPixInstructions(true);
    } catch (error) {
      console.error('Erro ao preparar cotação do Pix:', error);
      toast.error(error instanceof Error ? error.message : 'Não foi possível confirmar os valores. A chave Pix não foi exibida.');
    }
  };

  const handlePixInstructionsClose = () => {
    setShowPixInstructions(false);
    setHasSeenPixInstructions(true);
    localStorage.setItem('hasSeenPixInstructions', 'true');
    setPixPaymentInitiated(true);
    localStorage.setItem('pixPaymentInitiated', 'true');
    localStorage.setItem('isPixReturnFlow', 'true');
  };

  if (items.length === 0 && !hasPendingOrder) {
    return (
      <>
        {/* Backdrop to cover scrollbar */}
        <div 
          className="fixed inset-0 z-[9998]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
          onClick={onClose}
        />
        <div 
          className="fixed inset-y-0 right-0 w-full max-w-md z-[9999] flex flex-col"
          style={{
            backgroundColor: 'var(--bg-primary)',
            boxShadow: 'var(--shadow-2xl)',
            borderLeft: '1px solid var(--border-primary)'
          }}
        >
        <div 
          className="flex items-center justify-between p-4"
          style={{ borderBottom: '1px solid var(--border-primary)' }}
        >
          <h2 
            className="text-xl font-semibold"
            style={{ 
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)'
            }}
          >
            Carrinho
          </h2>
          <button 
            onClick={onClose} 
            className="p-2 rounded-full transition-all duration-300 hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-2"
            style={{
              color: 'var(--text-secondary)',
              backgroundColor: 'var(--bg-secondary)'
            }}
            aria-label="Fechar carrinho"
          >
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="text-center">
            <p 
              className="text-base mb-4"
              style={{ color: isWorldCupMode ? '#a1a1aa' : 'var(--text-secondary)' }}
            >
              Seu carrinho está vazio
            </p>
            <button 
              onClick={onClose} 
              className="px-6 py-2 rounded-lg transition-all duration-300 hover:scale-105"
              style={{
                background: isWorldCupMode 
                  ? 'linear-gradient(135deg, #fbbf24, #f59e0b)'
                  : 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))',
                color: isWorldCupMode ? '#000000' : 'var(--text-inverse)',
                boxShadow: 'var(--shadow-md)'
              }}
            >
              Ver Cardápio
            </button>
          </div>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      {/* Backdrop to cover scrollbar */}
      <div 
        className="fixed inset-0 z-[9998]"
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
        onClick={onClose}
      />
      <div 
      className="fixed inset-y-0 right-0 w-full max-w-md z-[9999] flex flex-col"
      style={{
        backgroundColor: 'var(--bg-primary)',
        boxShadow: 'var(--shadow-2xl)',
        borderLeft: '1px solid var(--border-primary)'
      }}
    >
      <div 
        className="flex items-center justify-between p-4"
        style={{ borderBottom: '1px solid var(--border-primary)' }}
      >
        <h2 
          className="text-xl font-semibold"
          style={{ 
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-display)'
          }}
        >
          Carrinho
        </h2>
        <button 
          onClick={onClose} 
          className="p-2 rounded-full transition-all duration-300 hover:scale-110"
          style={{
            color: 'var(--text-secondary)',
            backgroundColor: 'var(--bg-secondary)'
          }}
        >
          <X className="w-6 h-6" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {hasPendingOrder && (
          <div className="rounded-lg bg-blue-100 p-3 text-sm text-blue-900" role="status">
            Há uma tentativa anterior aguardando confirmação. Verifique esse pedido antes de fazer outro. Não repita o pagamento.
          </div>
        )}
        {items.map((item) => (
          <div 
            key={getCartItemKey(item)}
            className="rounded-lg p-4"
            style={{ backgroundColor: isWorldCupMode ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-secondary)' }}
          >
            <div className="flex justify-between items-start mb-2">
              <h4 
                className="font-medium text-base"
                style={{ color: 'var(--text-primary)' }}
              >
                {item.product.name}
              </h4>
              <button 
                onClick={() => onRemoveItem(getCartItemKey(item))}
                className="text-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 rounded px-1"
                style={{ color: '#ef4444' }}
                disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                aria-label={`Remover ${item.product.name} do carrinho${item.observations ? ` (${item.observations})` : ''}`}
              >
                Remover
              </button>
            </div>
            {item.observations && (
              <p 
                className="text-sm mb-2"
                style={{ color: 'var(--text-secondary)' }}
              >
                Obs: {item.observations}
              </p>
            )}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button 
                  onClick={() => onUpdateQuantity(getCartItemKey(item), item.quantity - 1)}
                  className="rounded-full p-2 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                  style={{ 
                    backgroundColor: isWorldCupMode ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-tertiary)',
                    color: isWorldCupMode ? '#15803d' : 'var(--text-primary)'
                  }}
                  disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                  aria-label={`Diminuir quantidade de ${item.product.name}${item.observations ? ` (${item.observations})` : ''}`}
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span 
                  className="w-8 text-center text-base" 
                  style={{ color: 'var(--text-primary)' }}
                  aria-label={`Quantidade: ${item.quantity}`}
                >
                  {item.quantity}
                </span>
                <button 
                  onClick={() => onUpdateQuantity(getCartItemKey(item), item.quantity + 1)}
                  className="rounded-full p-2 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                  style={{ 
                    backgroundColor: isWorldCupMode ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-tertiary)',
                    color: isWorldCupMode ? '#15803d' : 'var(--text-primary)'
                  }}
                  disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                  aria-label={`Aumentar quantidade de ${item.product.name}${item.observations ? ` (${item.observations})` : ''}`}
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span 
                className="font-medium text-base"
                style={{ color: isWorldCupMode ? '#15803d' : 'var(--text-primary)' }}
              >
                R$ {(item.product.price * item.quantity).toFixed(2)}
              </span>
            </div>
          </div>
        ))}

        <div className="border-t pt-4" style={{ borderColor: 'var(--border-primary)' }}>
          {!user ? (
            <div className="text-center text-sm p-4 rounded-lg" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}>
              <p>Faça login para aplicar cupons de desconto.</p>
            </div>
          ) : (
            <>
              {firstAvailableCoupon && !appliedCoupon && (
                <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-emerald-600 via-green-600 to-emerald-700 p-3.5 text-white shadow-md mb-4 animate-fade-in border border-emerald-500/30">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center space-x-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 backdrop-blur-sm text-yellow-300 shadow-inner flex-shrink-0">
                        <Gift className="w-5 h-5 animate-bounce" />
                      </div>
                      <div>
                        <p className="font-extrabold text-white text-xs sm:text-sm tracking-tight leading-tight">
                          🎉 Cupom de {firstAvailableCoupon.discount}% OFF disponível!
                        </p>
                        <p className="text-[11px] text-emerald-100 font-medium mt-0.5">
                          Código: <span className="font-mono font-bold text-yellow-300 bg-black/25 px-1.5 py-0.5 rounded">{firstAvailableCoupon.code}</span>
                        </p>
                      </div>
                    </div>
                    <button 
                      onClick={() => { if (firstAvailableCoupon) handleApplyCoupon(firstAvailableCoupon.code); }} 
                      className="px-3 py-2 rounded-lg font-bold text-xs bg-yellow-400 hover:bg-yellow-300 text-gray-950 shadow-md hover:scale-105 active:scale-95 transition-all flex-shrink-0"
                      disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                    >
                      Aplicar Agora ✨
                    </button>
                  </div>
                </div>
              )}
              <div className="flex gap-2 mb-2">
                <input 
                  type="text" 
                  placeholder="Cupom de desconto" 
                  value={couponCode} 
                  onChange={(e) => setCouponCode(e.target.value)} 
                  className="flex-1 p-3 border rounded-lg text-sm transition-colors duration-300" 
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    borderColor: 'var(--border-primary)',
                    color: 'var(--text-primary)'
                  }}
                  disabled={loadingCoupon || isMercadoPagoReturnFlow || isAwaitingPixPayment} 
                  ref={couponInputRef}
                  aria-label="Código do cupom de desconto"
                />
                <button 
                  onClick={() => handleApplyCoupon()} 
                  className="bg-green-600 text-white px-4 py-3 rounded-lg text-sm hover:bg-green-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 transition-colors" 
                  disabled={loadingCoupon || isMercadoPagoReturnFlow || isAwaitingPixPayment}
                  aria-label="Aplicar cupom de desconto"
                >
                  {loadingCoupon ? '...' : 'Aplicar'}
                </button>
              </div>
              {appliedCoupon && (
                <p className="text-green-600 dark:text-green-400 text-sm font-semibold mt-2" role="status" aria-live="polite">
                  Cupom {appliedCoupon.code} aplicado! {appliedCoupon.discount}% de desconto
                </p>
              )}
            </>
          )}
        </div>

        {changeCredit > 0 && (
          <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900" role="status">
            <p className="font-bold">Você tem {formatReais(Math.round(changeCredit * 100))} em crédito de troco</p>
            <p>Veja o valor a pagar no resumo do pedido.</p>
          </div>
        )}

        {/* Seleção de Dia – Ovos de Sushi (aparece apenas quando há itens desta categoria) */}
        {hasOvosDesSushi && (
          <div className="border-t pt-4">
            <div className="bg-gradient-to-r from-red-50 to-orange-50 border border-red-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-base">🍣</span>
                <h3 className="font-bold text-red-700 text-base">Ovos de Sushi – Entrega Especial</h3>
              </div>
              <p className="text-sm text-red-600 mb-4">Estes itens são entregues apenas aos fins de semana. Escolha o dia que prefere receber:</p>
              <div className="flex gap-2">
                <button
                  onClick={() => setSushiEggDeliveryDay('Sábado')}
                  className={`flex-1 py-3 rounded-xl text-sm font-bold border-2 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 ${
                    sushiEggDeliveryDay === 'Sábado'
                      ? 'bg-red-600 text-white border-red-600 shadow-md scale-105'
                      : 'bg-white text-gray-700 border-gray-300 hover:border-red-400 hover:bg-red-50'
                  }`}
                  aria-label="Selecionar entrega no Sábado"
                  aria-pressed={sushiEggDeliveryDay === 'Sábado'}
                >
                  <span aria-hidden="true">📅</span> Sábado
                </button>
                <button
                  onClick={() => setSushiEggDeliveryDay('Domingo')}
                  className={`flex-1 py-3 rounded-xl text-sm font-bold border-2 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 ${
                    sushiEggDeliveryDay === 'Domingo'
                      ? 'bg-red-600 text-white border-red-600 shadow-md scale-105'
                      : 'bg-white text-gray-700 border-gray-300 hover:border-red-400 hover:bg-red-50'
                  }`}
                  aria-label="Selecionar entrega no Domingo"
                  aria-pressed={sushiEggDeliveryDay === 'Domingo'}
                >
                  <span aria-hidden="true">📅</span> Domingo
                </button>
              </div>
              {!sushiEggDeliveryDay && (
                <p className="text-sm text-red-500 mt-2 font-medium" role="alert">
                  <span aria-hidden="true">⚠️</span> Obrigatório: selecione o dia de entrega para continuar.
                </p>
              )}
              {sushiEggDeliveryDay && (
                <p className="text-sm text-green-600 mt-2 font-medium" role="status" aria-live="polite">
                  <span aria-hidden="true">✅</span> Você receberá seus Ovos de Sushi no <strong>{sushiEggDeliveryDay}</strong>.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="border-t pt-4" style={{ borderColor: 'var(--border-primary)' }}>
          <h3 
            className="font-medium text-base mb-4"
            style={{ color: 'var(--text-primary)' }}
          >
            Tipo de Entrega
          </h3>
          <div className="space-y-2">
            {isFreeDelivery ? (
              <label className="flex flex-col text-left">
                <div className="flex items-center">
                  <input 
                    type="radio" 
                    checked={deliveryType === 'delivery'} 
                    onChange={() => setDeliveryType('delivery')} 
                    className="mr-2" 
                    disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                    aria-label="Delivery (Grátis)"
                  />
                  <span style={{ color: 'var(--text-primary)' }}>
                    Delivery (Grátis)
                  </span>
                </div>
                <div className="mt-2 ml-6 bg-red-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 w-fit animate-fade-in shadow-sm select-none">
                  No dia dos namorados o frete é por nossa conta
                  <span className="relative inline-flex items-center justify-center w-5 h-5 ml-1 shrink-0">
                    {/* Coração branco de fundo (estático e 20% maior) */}
                    <Heart className="absolute w-[18px] h-[18px] text-white fill-white" />
                    {/* Coração vermelho da frente (pulsando e no tamanho original) */}
                    <Heart className="absolute w-[15px] h-[15px] text-red-600 fill-red-600 animate-pulse" />
                  </span>
                </div>
              </label>
            ) : (
              <label className="flex items-center">
                <input 
                  type="radio" 
                  checked={deliveryType === 'delivery'} 
                  onChange={() => setDeliveryType('delivery')} 
                  className="mr-2" 
                  disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                  aria-label={`Delivery com taxa de R$ ${currentFeeValue.toFixed(2)}`}
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  Delivery (+R$ {currentFeeValue.toFixed(2)})
                </span>
              </label>
            )}
            <label className="flex items-center">
              <input 
                type="radio" 
                checked={deliveryType === 'pickup'} 
                onChange={() => setDeliveryType('pickup')} 
                className="mr-2" 
                disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                aria-label="Retirada no local sem taxa"
              />
              <span style={{ color: 'var(--text-primary)' }}>
                Retirada no local (Grátis)
              </span>
            </label>
          </div>
        </div>

        {deliveryType === 'delivery' && (
          <div>
            <label 
              htmlFor="deliveryAddress" 
              className="block text-sm font-medium mb-2"
              style={{ color: 'var(--text-primary)' }}
            >
              Endereço para entrega
            </label>
            <textarea 
              id="deliveryAddress"
              value={address} 
              onChange={(e) => setAddress(e.target.value)} 
              placeholder="Rua, número, bairro..." 
              className="w-full p-3 border rounded-lg text-sm" 
              style={{
                backgroundColor: 'var(--bg-primary)',
                borderColor: 'var(--border-primary)',
                color: 'var(--text-primary)'
              }}
              rows={3} 
              disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
              aria-label="Endereço completo para entrega"
            />
          </div>
        )}

        <div className="border-t pt-4" style={{ borderColor: 'var(--border-primary)' }}>
          <h3 
            className="font-medium text-base mb-4"
            style={{ color: 'var(--text-primary)' }}
          >
            Forma de Pagamento
          </h3>
          <div className="space-y-2">
            <label className="flex items-center">
              <input 
                type="radio" 
                name="paymentMethod" 
                checked={paymentMethod === 'pix'} 
                onChange={() => { void handlePixSelection(); }} 
                className="mr-2" 
                disabled={isPreparingQuote || isMercadoPagoReturnFlow || isAwaitingPixPayment || (!canPlaceOrder && !pixPaymentInitiated)}
                aria-label="Pagamento via PIX"
              />
              <Smartphone className="w-4 h-4 mr-2" aria-hidden="true" />
              <span style={{ color: 'var(--text-primary)' }}>PIX</span>
            </label>
            {paymentMethod === 'pix' && hasSeenPixInstructions && pixKeyValue && (
              <div 
                className="ml-6 mt-2 p-3 rounded-lg flex items-center justify-between"
                style={{ backgroundColor: isWorldCupMode ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-secondary)' }}
              >
                <div>
                  <p 
                    className="text-xs"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Chave PIX:
                  </p>
                  <p 
                    className="font-mono text-sm break-all"
                    style={{ color: isWorldCupMode ? '#15803d' : 'var(--text-primary)' }}
                  >
                    {pixKeyValue}
                  </p>
                </div>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(pixKeyValue);
                    toast.success('Chave PIX copiada!');
                  }}
                  className="ml-4 p-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                  style={{
                    backgroundColor: isWorldCupMode ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-tertiary)',
                    color: isWorldCupMode ? '#15803d' : 'var(--text-primary)'
                  }}
                  aria-label="Copiar chave PIX"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            )}
            {!pixKeyValue && paymentMethod === 'pix' && (
              <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-lg text-sm mt-2">Atenção: A chave Pix não foi configurada no painel administrativo. Por favor, escolha outra forma de pagamento.</div>
            )}
            <label className="flex items-center">
              <input 
                type="radio" 
                name="paymentMethod" 
                checked={paymentMethod === 'card'} 
                onChange={() => { setPaymentMethod('card'); setHasSeenPixInstructions(false); localStorage.removeItem('hasSeenPixInstructions'); clearPixFlags(); }} 
                className="mr-2" 
                disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment || (!canPlaceOrder && !isMercadoPagoAcknowledged)}
                aria-label="Pagamento com cartão via Mercado Pago"
              />
              <CreditCard className="w-4 h-4 mr-2" aria-hidden="true" />
              <span style={{ color: 'var(--text-primary)' }}>
                Cartão - você será redirecionado para o mercado pago
              </span>
            </label>
            <label className="flex items-center">
              <input 
                type="radio" 
                name="paymentMethod" 
                checked={paymentMethod === 'cash'} 
                onChange={() => { setPaymentMethod('cash'); setHasSeenPixInstructions(false); localStorage.removeItem('hasSeenPixInstructions'); localStorage.removeItem('hasSeenMercadoPagoWarning'); setIsMercadoPagoAcknowledged(false); clearPixFlags(); }} 
                className="mr-2" 
                disabled={isMercadoPagoReturnFlow || isAwaitingPixPayment}
                aria-label="Pagamento em dinheiro na entrega"
              />
              <DollarSign className="w-4 h-4 mr-2" aria-hidden="true" />
              <span style={{ color: 'var(--text-primary)' }}>
                Dinheiro (na entrega)
              </span>
            </label>
          </div>
        </div>

        {paymentMethod === 'cash' && (
          <div ref={cashOptionsRef} className="border-t pt-4" style={{ borderColor: 'var(--border-primary)' }}>
            <h3 
              className="font-medium mb-2"
              style={{ color: 'var(--text-primary)' }}
            >
              Precisa de troco?
            </h3>
            <div className="flex gap-2 mb-3">
              <button
                onClick={() => setNeedsChange(true)}
                className={`flex-1 py-2 rounded-lg text-sm font-medium border-2 transition-colors focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 ${needsChange === true ? (isWorldCupMode ? 'bg-green-600 text-white border-green-600 shadow-sm' : 'bg-red-600 text-white border-red-600') : 'border-gray-300 hover:bg-gray-50'}`}
                style={needsChange !== true ? { 
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border-primary)'
                } : {}}
                aria-label="Sim, preciso de troco"
                aria-pressed={needsChange === true}
              >
                Sim
              </button>
              <button
                onClick={() => { setNeedsChange(false); setChangeForAmount(''); }}
                className={`flex-1 py-2 rounded-lg text-sm font-medium border-2 transition-colors focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 ${needsChange === false ? (isWorldCupMode ? 'bg-green-600 text-white border-green-600 shadow-sm' : 'bg-red-600 text-white border-red-600') : 'border-gray-300 hover:bg-gray-50'}`}
                style={needsChange !== false ? { 
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border-primary)'
                } : {}}
                aria-label="Não preciso de troco"
                aria-pressed={needsChange === false}
              >
                Não
              </button>
            </div>
            {needsChange === true && (
              <div className="animate-fade-in">
                <label 
                  htmlFor="changeFor" 
                  className="block text-sm font-medium mb-1"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Troco para quanto?
                </label>
                <input
                  id="changeFor"
                  type="number"
                  value={changeForAmount}
                  onChange={(e) => setChangeForAmount(e.target.value)}
                  className="w-full p-3 border rounded-lg text-sm"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    borderColor: 'var(--border-primary)',
                    color: 'var(--text-primary)'
                  }}
                  placeholder="Ex: 50.00"
                  min={total}
                  aria-label="Valor para o qual precisa de troco"
                  aria-describedby="changeCalculation"
                />
                {parseFloat(changeForAmount) > payableCents / 100 && (
                  <p id="changeCalculation" className="text-sm text-green-600 mt-2" role="status" aria-live="polite">
                    Seu troco será de: <strong>{formatReais(Math.round(parseFloat(changeForAmount) * 100) - payableCents)}</strong>
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div 
        className="border-t p-4"
        style={{
          borderColor: 'var(--border-primary)',
          backgroundColor: 'var(--bg-secondary)'
        }}
      >
        <div className="space-y-2 text-sm mb-4">
          <div className="flex justify-between">
            <span style={{ color: 'var(--text-primary)' }}>Subtotal:</span>
            <span style={{ color: 'var(--text-primary)' }}>R$ {subtotal.toFixed(2)}</span>
          </div>
          {deliveryType === 'delivery' && (
            <div className="flex justify-between">
              <span style={{ color: 'var(--text-primary)' }}>Taxa de entrega:</span>
              <span style={isFreeDelivery ? { color: '#ef4444', fontStyle: 'italic', fontWeight: 'bold' } : { color: 'var(--text-primary)' }}>
                {isFreeDelivery ? 'Grátis' : `R$ ${deliveryFee.toFixed(2)}`}
              </span>
            </div>
          )}
          {discount > 0 && (
            <div className="flex justify-between text-green-600">
              <span>Desconto:</span>
              <span>-R$ {discount.toFixed(2)}</span>
            </div>
          )}
          {previewDiscountCents > 0 && (
            <div className="flex justify-between gap-3 font-medium text-green-700 dark:text-green-400">
              <span>Crédito de troco anterior</span>
              <strong>− {formatReais(previewDiscountCents)}</strong>
            </div>
          )}
          {coveredByCredit && <p className="text-sm font-medium text-green-700">Pedido coberto pelo saldo de troco.</p>}
          <div 
            className="flex justify-between font-bold text-lg border-t pt-2"
            style={{ borderColor: 'var(--border-primary)' }}
          >
            <span style={{ color: 'var(--text-primary)' }}>Total a pagar:</span>
            <span style={{ color: isWorldCupMode ? '#15803d' : 'var(--text-primary)' }}>
              {formatReais(payableCents)}
            </span>
          </div>
        </div>

        {!canFinishOrder && !hasPendingOrder && (
          <div className="mb-4 p-3 bg-red-100 text-red-800 text-sm rounded-lg text-center" role="alert">
            O restaurante está fechado. Não é possível finalizar o pedido agora.
          </div>
        )}
        {canPlaceOrder && !isStoreOpen && (
          <div className="mb-4 p-3 bg-blue-100 text-blue-800 text-sm rounded-lg text-center" role="status">
            {hasAfterHoursAccess
              ? 'Atendimento liberado especialmente para você.'
              : 'O restaurante está fechado, mas você pode agendar seu pedido para mais tarde.'}
          </div>
        )}
        {!canPlaceOrder && hasExternalPaymentInProgress && (
          <div className="mb-4 p-3 bg-blue-100 text-blue-800 text-sm rounded-lg text-center" role="status">
            O restaurante fechou, mas você pode concluir o pedido cujo pagamento já foi iniciado.
          </div>
        )}
        {!user && (
          <div className="mb-4 p-3 bg-orange-100 text-orange-800 text-sm rounded-lg text-center" role="alert">
            Faça login para finalizar seu pedido.
          </div>
        )}
        <button
          onClick={handleFinishOrder}
          disabled={
            isSubmitting || 
            !user || 
            (!hasPendingOrder && (
              !canFinishOrder || !paymentChoice ||
              (!coveredByCredit && paymentMethod === 'pix' && (!pixKeyValue || !hasSeenPixInstructions))
            ))
          }
          className={`w-full py-3 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-offset-2 ${
            isWorldCupMode
              ? 'bg-yellow-400 text-zinc-950 hover:bg-yellow-500 focus:ring-yellow-400'
              : 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500'
          } ${
            isWorldCupWarningAcknowledged
              ? 'animate-pulse ring-4 ring-green-500 shadow-[0_0_15px_rgba(34,197,94,0.6)]'
              : isValentineWarningAcknowledged
                ? 'animate-pulse ring-4 ring-pink-500 shadow-[0_0_15px_rgba(236,72,153,0.6)]'
                : (paymentMethod === 'card' && isMercadoPagoAcknowledged)
                  ? 'animate-pulse ring-4 ring-red-300'
                  : ''
          }`}
          aria-label={isSubmitting ? 'Finalizando pedido, aguarde' : hasPendingOrder ? 'Verificar pedido anterior' : 'Finalizar pedido'}
        >
          {isSubmitting ? 'Finalizando...' : hasPendingOrder ? 'Verificar pedido anterior' : 'Finalizar Pedido'}
        </button>
      </div>

      {showMercadoPagoWarning && (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-4 animate-fade-in">
          <div className="bg-white rounded-lg shadow-2xl max-w-sm w-full p-6 text-center animate-scale-in">
            <ExternalLink className="w-12 h-12 mx-auto text-blue-600 mb-4" />
            <h3 className="text-lg font-bold text-gray-800 mb-2">Atenção ao Pagamento!</h3>
            <p className="text-gray-600 mb-4">Você será redirecionado para o pagamento no cartão via link Mercado Pago. Após o pagamento, retorne ao carrinho e finalize o pedido por favor!</p>
            <p className="mb-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
              Informe <strong>{formatReais(payableCents)}</strong> no Mercado Pago.
            </p>
            <button onClick={() => { void handleMercadoPagoConfirm(); }} disabled={isPreparingQuote} className="w-full bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:opacity-60">{isPreparingQuote ? 'Confirmando valores...' : 'Entendi'}</button>
          </div>
        </div>
      )}

      {showPixInstructions && pixKeyValue && (
        <PixInstructionsModal
          pixKey={pixKeyValue}
          onClose={handlePixInstructionsClose}
          total={payableCents / 100}
        />
      )}

      {showPixReturnConfirmation && (
        <PixReturnConfirmationModal
          onClose={() => {
            setShowPixReturnConfirmation(false);
            setHasAcknowledgedPixReturnConfirmation(true);
            localStorage.setItem('hasAcknowledgedPixReturnConfirmation', 'true');
          }}
        />
      )}

      {showValentineWarning && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[100000] p-4 animate-fade-in">
          <div className="bg-white dark:bg-zinc-950 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center border border-pink-100 dark:border-rose-950 animate-scale-in">
            <div className="inline-flex items-center justify-center p-3 bg-rose-50 dark:bg-rose-950/30 rounded-full mb-3 border border-rose-100 dark:border-rose-900/30">
              <Heart className="w-8 h-8 text-rose-500 fill-rose-500 animate-pulse" />
            </div>
            <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-2">Aviso Importante</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 leading-relaxed font-medium">
              Aviso: seu pedido será agendado para entrega na sexta-feira.
            </p>
            <button
              onClick={() => {
                setIsValentineWarningAcknowledged(true);
                setShowValentineWarning(false);
                toast.success('Aviso confirmado! Clique em Finalizar Pedido novamente.');
              }}
              className="w-full bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-white font-extrabold py-3 rounded-xl transition-all duration-300 shadow-md shadow-pink-500/10 hover:shadow-pink-500/20 active:scale-[0.98] cursor-pointer text-sm"
            >
              Estou ciente ❤️
            </button>
          </div>
        </div>
      )}

      {/* WorldCup Warning — ativo apenas para Comandatuba */}
      {isComandatuba && showWorldCupWarning && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[100000] p-4 animate-fade-in">
          <div className="bg-white dark:bg-zinc-950 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center border border-green-100 dark:border-green-950 animate-scale-in">
            <div className="inline-flex items-center justify-center p-3 bg-green-50 dark:bg-green-950/30 rounded-full mb-3 border border-green-100 dark:border-green-900/30">
              <span className="text-3xl animate-bounce">⚽</span>
            </div>
            <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-2">Aviso Importante</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 leading-relaxed font-medium">
              {renderBoldText(worldCupPopupSettings?.checkoutWarning || 'Aviso: seu pedido será agendado para entrega na sexta-feira a partir das 18h.')}
            </p>
            <button
              onClick={() => {
                setIsWorldCupWarningAcknowledged(true);
                setShowWorldCupWarning(false);
                toast.success('Aviso confirmado! Clique em Finalizar Pedido novamente.');
              }}
              className="w-full bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white font-extrabold py-3 rounded-xl transition-all duration-300 shadow-md shadow-green-500/10 hover:shadow-green-500/20 active:scale-[0.98] cursor-pointer text-sm"
            >
              Estou ciente ⚽
            </button>
          </div>
        </div>
      )}
    </div>
    </>
  );
};
