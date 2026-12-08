/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Prevent circular dependencies across all packages and apps.',
      from: {},
      to: { circular: true }
    },
    {
      name: 'no-cross-module-internals',
      severity: 'error',
      comment:
        'Bounded contexts in apps/api/src/modules/* may only communicate through another module public index.ts facade, never internal files.',
      from: {
        path: '^apps/api/src/modules/([^/]+)/'
      },
      to: {
        path: '^apps/api/src/modules/([^/]+)/.+',
        pathNot: ['^apps/api/src/modules/$1/', '^apps/api/src/modules/[^/]+/index\\.ts$']
      }
    },
    {
      name: 'domain-must-be-pure',
      severity: 'error',
      comment:
        'Domain layers must not depend on HTTP frameworks, database drivers, infrastructure adapters, or HTTP controllers.',
      from: {
        path: '^apps/api/src/modules/[^/]+/domain/'
      },
      to: {
        path: '(^node_modules/(fastify|pg|@fastify)/|^apps/api/src/modules/[^/]+/(infrastructure|http)/|^apps/api/src/shared/db)'
      }
    },
    {
      name: 'web-cannot-import-backend',
      severity: 'error',
      comment:
        'Frontend (apps/web) must communicate with the backend exclusively through @slotforge/contracts.',
      from: {
        path: '^apps/web/'
      },
      to: {
        path: '^apps/(api|worker)/'
      }
    },
    {
      name: 'packages-cannot-import-apps',
      severity: 'error',
      comment: 'Shared packages must remain app-agnostic.',
      from: {
        path: '^packages/'
      },
      to: {
        path: '^apps/'
      }
    },
    {
      name: 'fsd-shared-cannot-import-upper-layers',
      severity: 'error',
      comment: 'In Feature-Sliced Design (apps/web), shared/ cannot import from features/ or pages/.',
      from: {
        path: '^apps/web/src/shared/'
      },
      to: {
        path: '^apps/web/src/(features|pages|app)/'
      }
    }
  ],
  options: {
    doNotFollow: {
      path: 'node_modules'
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.base.json'
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default']
    },
    exclude: {
      path: '(dist|coverage|node_modules)'
    }
  }
};
