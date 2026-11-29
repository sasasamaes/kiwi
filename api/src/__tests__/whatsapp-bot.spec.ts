import { Test, TestingModule } from '@nestjs/testing';
import { createHmac } from 'node:crypto';

import { KapsoWebhookController } from '../whatsapp-bot/kapso.webhook.controller';
import { KapsoWebhookService } from '../whatsapp-bot/kapso-webhook.service';
import { normalizeCRPhone } from '../whatsapp-bot/order-extractor.service';
import { CoverageService } from '../service-area/coverage.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { geocodeAddress } from '../whatsapp-bot/kapso-webhook.service';

process.env.KAPSO_WEBHOOK_SECRET = 'test-webhook-secret';
process.env.GEMINI_API_KEY = 'test-key';

(CoverageService as unknown as { inServiceArea: jest.Mock }).inServiceArea = jest.fn();

CoverageService.prototype.recordInterest = async () => {};

const PHONE = '88887777';
const MERCHANT_ID = 'merchant-1';

function payload(text: string, from = PHONE) {
  return {
    message: {
      id: 'msg-1',
      timestamp: '1700000000',
      type: 'text',
      from,
      text: { body: text },
    },
    conversation: { id: 'conv-1', phone_number: `506${from}` },
    phone_number_id: 'phone-1',
  };
}

function signature(raw: string) {
  return createHmac('sha256', 'test-webhook-secret').update(raw).digest('hex');
}

describe('WhatsApp bot pedidos', () => {
  let moduleRef: TestingModule;
  let controller: KapsoWebhookController;
  let prisma: {
    user: { findFirst: jest.Mock };
    whatsappPendingOrder: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
      delete: jest.Mock;
      deleteMany: jest.Mock;
    };
  };
  let whatsapp: { sendTextMessage: jest.Mock; isConfigured: jest.Mock };
  let orders: { create: jest.Mock; quoteDelivery: jest.Mock };
  let extract: jest.Mock;
  let coverage: jest.Mock;

  beforeEach(async () => {
    jest.clearAllMocks();
    extract = jest.fn();
    coverage = (CoverageService as unknown as { inServiceArea: jest.Mock }).inServiceArea;
    coverage.mockReturnValue(true);

    // Mock geocodeAddress to return a valid result instead of making real HTTP calls
    globalThis.__MOCK_GEOCODE__ = {
      'Avenida Central, San José': { lat: 9.93, lng: -84.09, city: 'San José' },
    };

    prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: MERCHANT_ID }) },
      whatsappPendingOrder: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest
          .fn()
          .mockImplementation(({ create }) => Promise.resolve({ id: 'pending-1', ...create })),
        delete: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    whatsapp = {
      sendTextMessage: jest.fn().mockResolvedValue({}),
      isConfigured: jest.fn().mockReturnValue(true),
    };
    orders = {
      create: jest.fn().mockResolvedValue({ orderNumber: 42 }),
      quoteDelivery: jest.fn().mockResolvedValue({
        zoneBase: 1000,
        distanceKm: 2.5,
        deliveryLat: 9.93,
        deliveryLng: -84.09,
      }),
    };

    moduleRef = await Test.createTestingModule({
      controllers: [KapsoWebhookController],
      providers: [
        KapsoWebhookService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: WhatsappService,
          useValue: whatsapp,
        },
        {
          provide: OrdersService,
          useValue: orders,
        },
        {
          provide: CoverageService,
          useValue: new (CoverageService as any)(),
        },
      ],
    })
      .overrideProvider(KapsoWebhookService)
      .useValue({
        ...new KapsoWebhookService(
          prisma as never,
          whatsapp as never,
          orders as never,
          new (CoverageService as any)(),
        ),
        extractWithGemini: extract,
      })
      .compile();

    controller = moduleRef.get(KapsoWebhookController);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  async function post(rawBody: string, sig = signature(rawBody)) {
    return controller.handle({
      body: JSON.parse(rawBody),
      rawBody,
      headers: {
        'x-webhook-signature': sig,
        'x-webhook-event': 'message.received',
      },
    } as never);
  }

  it('rechaza un webhook con HMAC inválido y no llama a Gemini', async () => {
    const res = await post(JSON.stringify(payload('hola')), 'bad-signature');

    expect(res).toEqual({ received: false });
    expect(extract).not.toHaveBeenCalled();
    expect(whatsapp.sendTextMessage).not.toHaveBeenCalled();
  });

  it('responde que el número no está registrado y no guarda estado', async () => {
    prisma.user.findFirst.mockResolvedValue(null);

    const res = await post(JSON.stringify(payload('hola')));

    expect(res).toEqual({ received: true });
    expect(whatsapp.sendTextMessage).toHaveBeenCalledWith(
      PHONE,
      expect.stringContaining('no registrado'),
    );
    expect(prisma.whatsappPendingOrder.upsert).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
  });

  it('extrae el pedido, guarda el presupuesto con al menos el precio del viaje y responde el total', async () => {
    extract.mockResolvedValue({
      intent: 'delivery_request',
      deliveryAddress: 'Avenida Central, San José',
      customerName: 'Ana',
      customerPhone: '88887777',
      productsTotal: 5000,
      paymentMethod: 'cash',
      notes: null,
    });

    const res = await post(JSON.stringify(payload('quiero delivering')));

    expect(res).toEqual({ received: true });
    expect(orders.quoteDelivery).toHaveBeenCalledWith(MERCHANT_ID, 'Avenida Central, San José');
    expect(prisma.whatsappPendingOrder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { phone: '8888-7777' },
        create: expect.objectContaining({
          phone: '8888-7777',
          tripPrice: 1000,
          payload: expect.objectContaining({
            deliveryAddress: 'Avenida Central, San José',
            deliveryLat: 9.93,
            deliveryLng: -84.09,
            productsTotal: 5000,
          }),
        }),
      }),
    );
    expect(whatsapp.sendTextMessage).toHaveBeenCalledWith(
      '8888-7777',
      expect.stringContaining('₡1000'),
    );
  });

  it('confirma con idempotency key estable y reutiliza las coordenadas presupuestadas', async () => {
    prisma.whatsappPendingOrder.findUnique.mockResolvedValue({
      id: 'pending-9',
      phone: PHONE,
      tripPrice: 1000,
      payload: {
        deliveryAddress: 'Avenida Central, San José',
        customerName: 'Ana',
        customerPhone: '88887777',
        productsTotal: 5000,
        paymentMethod: 'cash',
        notes: null,
        deliveryLat: 9.93,
        deliveryLng: -84.09,
      },
    });

    const res = await post(JSON.stringify(payload('sí')));

    expect(res).toEqual({ received: true });
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(orders.create).toHaveBeenCalledWith(
      MERCHANT_ID,
      expect.objectContaining({
        idempotencyKey: 'wa:8888-7777:pending-9',
        deliveryAddress: 'Avenida Central, San José',
        deliveryLat: 9.93,
        deliveryLng: -84.09,
      }),
    );
    expect(extract).not.toHaveBeenCalled();
    expect(prisma.whatsappPendingOrder.delete).toHaveBeenCalledWith({
      where: { phone: '8888-7777' },
    });
  });

  it('no crea un segundo pedido si la confirmación se reenvía', async () => {
    prisma.whatsappPendingOrder.findUnique.mockResolvedValue({
      id: 'pending-9',
      phone: PHONE,
      tripPrice: 1000,
      payload: {
        deliveryAddress: 'Avenida Central, San José',
        customerName: 'Ana',
        customerPhone: '88887777',
        productsTotal: 5000,
        paymentMethod: 'cash',
        notes: null,
        deliveryLat: 9.93,
        deliveryLng: -84.09,
      },
    });
    // Kapso reenvía el mismo evento: el pendiente ya fue borrado.
    prisma.whatsappPendingOrder.findUnique.mockResolvedValueOnce(null);

    await post(JSON.stringify(payload('sí')));
    extract.mockResolvedValue(null);
    const res = await post(JSON.stringify(payload('sí')));

    expect(res).toEqual({ received: true });
    expect(orders.create).toHaveBeenCalledTimes(1);
  });

  it('responde ayuda si el intent es otro y no guarda pendiente', async () => {
    extract.mockResolvedValue({ intent: 'other' });

    await post(JSON.stringify(payload('¿cuánto cuesta el menú?')));

    expect(whatsapp.sendTextMessage).toHaveBeenCalledWith(
      '8888-7777',
      expect.stringContaining('ayuda'),
    );
    expect(prisma.whatsappPendingOrder.upsert).not.toHaveBeenCalled();
  });

  it('pide una dirección completa si la extracción la trae corta', async () => {
    extract.mockResolvedValue({
      intent: 'delivery_request',
      deliveryAddress: 'x',
      customerPhone: '88887777',
      productsTotal: 5000,
      paymentMethod: 'cash',
    });

    await post(JSON.stringify(payload('pedido')));

    expect(whatsapp.sendTextMessage).toHaveBeenCalledWith(
      '8888-7777',
      expect.stringContaining('dirección'),
    );
    expect(prisma.whatsappPendingOrder.upsert).not.toHaveBeenCalled();
  });

  it('rechaza fuera de cobertura y registra interés sin guardar pendiente', async () => {
    extract.mockResolvedValue({
      intent: 'delivery_request',
      deliveryAddress: 'Avenida Central, San José',
      customerPhone: '88887777',
      productsTotal: 5000,
      paymentMethod: 'cash',
    });
    coverage.mockReturnValue(false);
    const recordInterest = jest
      .spyOn(CoverageService.prototype, 'recordInterest')
      .mockResolvedValue(undefined as never);

    await post(JSON.stringify(payload('pedido')));

    expect(recordInterest).toHaveBeenCalledWith(
      expect.objectContaining({ city: 'Avenida Central, San José' }),
    );
    expect(whatsapp.sendTextMessage).toHaveBeenCalledWith(
      '8888-7777',
      expect.stringContaining('Todavía no llegamos a tu zona'),
    );
    expect(prisma.whatsappPendingOrder.upsert).not.toHaveBeenCalled();
    recordInterest.mockRestore();
  });

  it('no crea pedido si el pendiente venció; reextrae en su lugar', async () => {
    prisma.whatsappPendingOrder.findUnique.mockResolvedValue({
      id: 'pending-old',
      phone: PHONE,
      tripPrice: 1000,
      expiresAt: new Date(Date.now() - 60_000),
      payload: {
        deliveryAddress: 'Avenida Central, San José',
        customerPhone: '88887777',
        productsTotal: 5000,
        paymentMethod: 'cash',
        deliveryLat: 9.93,
        deliveryLng: -84.09,
      },
    });
    extract.mockResolvedValue({ intent: 'other' });

    const res = await post(JSON.stringify(payload('sí')));

    expect(res).toEqual({ received: true });
    expect(orders.create).not.toHaveBeenCalled();
    expect(extract).toHaveBeenCalled();
  });
});

describe('normalizeCRPhone', () => {
  it.each([
    ['8888-7777', '8888-7777'],
    ['88887777', '8888-7777'],
    ['+506 8888 7777', '8888-7777'],
    ['50688887777', '8888-7777'],
  ])('normaliza %s', (input, expected) => {
    expect(normalizeCRPhone(input)).toBe(expected);
  });

  it.each(['123', '123456789', null, undefined])('rechaza %p', (input) => {
    expect(normalizeCRPhone(input)).toBeNull();
  });
});
