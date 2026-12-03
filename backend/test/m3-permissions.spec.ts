import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { PermissionsGuard } from '../src/shared/auth/permissions.guard';
import { PERMISSIONS_KEY } from '../src/common/decorators/permissions.decorator';
import { WorkOrdersController } from '../src/modules/m3-maintenance/work-orders.controller';

/**
 * M3-11 越权防护证据。
 *
 * 之前只测了 Service 层「非本人不可操作」，而 @Permissions 守卫是 Controller 层的
 * 另一道门。manage / stats 两个权限码此前没有任何越权用例，评审时拿不出证据。
 *
 * 这里用真实的 Controller 方法和真实的 PermissionsGuard：
 * - Reflector 从方法元数据读取 @Permissions 声明，骗不了人；
 * - guard.canActivate 是线上跑的同一段代码，不放宽、不打桩。
 */
describe('M3 权限码与越权防护（M3-11）', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function contextFor(method: (...args: unknown[]) => unknown, permissions: string[]) {
    return {
      getHandler: () => method,
      getClass: () => WorkOrdersController,
      switchToHttp: () => ({ getRequest: () => ({ user: { permissions } }) }),
    } as unknown as ExecutionContext;
  }

  it('六个权限码全部挂在真实的控制器方法上', () => {
    const expected: Record<string, string> = {
      report: 'workorder.report',
      dispatch: 'workorder.dispatch',
      start: 'workorder.handle',
      accept: 'workorder.accept',
      resolveAppeal: 'workorder.manage',
      stats: 'workorder.stats',
    };
    for (const [methodName, code] of Object.entries(expected)) {
      const method = (WorkOrdersController.prototype as unknown as Record<string, unknown>)[methodName];
      expect(typeof method).toBe('function');
      expect(reflector.get<string[]>(PERMISSIONS_KEY, method as () => unknown)).toContain(code);
    }
  });

  it('manage：没有 workorder.manage 的派单员不能裁决申诉', () => {
    const method = WorkOrdersController.prototype.resolveAppeal;
    expect(() => guard.canActivate(contextFor(method, ['workorder.dispatch']))).toThrow(
      ForbiddenException,
    );
  });

  it('manage：有 workorder.manage 的管理员可以裁决申诉', () => {
    const method = WorkOrdersController.prototype.resolveAppeal;
    expect(guard.canActivate(contextFor(method, ['workorder.manage']))).toBe(true);
  });

  it('stats：没有 workorder.stats 的维修员不能看统计与技师画像', () => {
    const method = WorkOrdersController.prototype.stats;
    const techMethod = WorkOrdersController.prototype.technicians;
    expect(() => guard.canActivate(contextFor(method, ['workorder.handle']))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(contextFor(techMethod, ['workorder.handle']))).toThrow(
      ForbiddenException,
    );
  });

  it('stats：有 workorder.stats 的管理员可以看统计与技师画像', () => {
    const method = WorkOrdersController.prototype.stats;
    const techMethod = WorkOrdersController.prototype.technicians;
    expect(guard.canActivate(contextFor(method, ['workorder.stats']))).toBe(true);
    expect(guard.canActivate(contextFor(techMethod, ['workorder.stats']))).toBe(true);
  });

  it('台账三权限任一放行，三者皆无则拒绝', () => {
    const method = WorkOrdersController.prototype.listAll;
    for (const code of ['workorder.dispatch', 'workorder.manage', 'workorder.stats']) {
      expect(guard.canActivate(contextFor(method, [code]))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor(method, ['workorder.report']))).toThrow(
      ForbiddenException,
    );
  });

  it('未声明权限的详情路由只做身份认证，不放宽也不加码', () => {
    const method = WorkOrdersController.prototype.detail;
    expect(guard.canActivate(contextFor(method, []))).toBe(true);
  });
});
