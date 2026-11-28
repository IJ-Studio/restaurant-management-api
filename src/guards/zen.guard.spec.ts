import { HttpException } from '@nestjs/common';
import { shouldBlockRequest } from '@aikidosec/firewall';

import { ZenGuard } from './zen.guard';

jest.mock('@aikidosec/firewall', () => ({ shouldBlockRequest: jest.fn() }));
const zen = shouldBlockRequest as jest.Mock;

describe('ZenGuard', () => {
  it('un bloqueo de Zen sí se aplica (antes el catch se lo tragaba)', async () => {
    zen.mockReturnValue({ block: true, type: 'blocked' });
    await expect(new ZenGuard().canActivate()).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('si Zen falla deja pasar la petición', async () => {
    zen.mockImplementation(() => {
      throw new Error('caído');
    });
    await expect(new ZenGuard().canActivate()).resolves.toBe(true);
  });
});
