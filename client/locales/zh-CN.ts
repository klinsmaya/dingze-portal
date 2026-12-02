import fileUi from '../extensions/nocobase-file-component-ui/locales/zh-CN.js';
import type { AppResource } from './en-US.js';
import systemZhCN from './system/zh-CN.js';

const zhCN: AppResource = {
  ...systemZhCN,
  ...fileUi,
  app: {
    ...systemZhCN.app,
    title: '自驱战略 · 定三责',
  },
  dingze: {
    section: {
      title: '自驱战略 · 定三责',
    },
    files: {
      materialsUsage: '企业资料原件',
    },
    settings: {
      workflows: {
        title: '定责流程管理',
      },
    },
    actions: {
      read: '查看',
      manage: '管理',
    },
    nav: {
      projects: '我的项目',
      board: '咨询师工作台',
      sample: '示例项目',
      help: '使用指南',
      enterprise: '成员管理',
      enterpriseMembers: '企业成员',
      enterpriseConsultants: '咨询师',
      enterpriseInvites: '邀请注册',
      expert: '专家咨询',
      ops: '运营管理',
      opsBoard: '运营看板',
      opsEnterprises: '企业与开通',
      opsCamps: '训练营批次',
      opsTeam: '咨询团队',
      opsMethods: '方法与规则包',
    },
    objects: {
      projects: {
        title: '咨询项目',
        actions: {
          view: {
            title: '查看',
            description: '查看获授权企业的项目列表与阶段进度。',
          },
          create: {
            title: '新建',
            description: '新建咨询陪跑或企业自助项目。',
          },
          edit: {
            title: '编辑',
            description: '调整项目年度、服务方式与基础配置。',
          },
          archive: {
            title: '归档',
            description: '归档或恢复项目。',
          },
          delete: {
            title: '删除',
            description: '二次确认项目名称后永久删除项目。',
          },
          manageMembers: {
            title: '成员管理',
            description: '按三级权限维护项目成员与项目角色。',
          },
        },
      },
      artifacts: {
        title: '定责成果',
        actions: {
          view: {
            title: '查看',
            description: '查看各阶段成果表、历史版本与修订对比。',
          },
          edit: {
            title: '编辑',
            description: '保存成果草稿、记录修改与发表批注。',
          },
          transition: {
            title: '流转',
            description: '执行本步完成、提交复核、复核通过、退回与定版。',
          },
          forceTransition: {
            title: '强制流转',
            description: '作为咨询管理员填写原因后执行强制定版或强制退回。',
          },
          export: {
            title: '导出',
            description: '导出 Excel、Word 年度经营计划书与导图。',
          },
        },
      },
      materials: {
        title: '企业资料与画像',
        actions: {
          view: {
            title: '查看',
            description: '查阅、检索并下载授权项目与企业共用资料。',
          },
          upload: {
            title: '上传附件',
            description: '在填写成果表时上传附件供解析抽取。',
          },
          manage: {
            title: '管理资料库',
            description: '管理项目资料库、企业共用标记与企业画像。',
          },
        },
      },
      enterprises: {
        title: '企业档案',
        actions: {
          view: {
            title: '查看',
            description: '查看企业档案、组织部门与成员名单。',
          },
          provision: {
            title: '开通企业',
            description: '开通新企业并创建首位企业管理员账号。',
          },
          edit: {
            title: '编辑',
            description: '修改企业状态与企业自建项目开关。',
          },
          manageMembers: {
            title: '成员管理',
            description: '开通企业成员、审核邀请注册与维护部门归属。',
          },
        },
      },
      camps: {
        title: '训练营批次',
        actions: {
          view: {
            title: '查看',
            description: '查看训练营营前准备、现场看板与结营小结。',
          },
          manage: {
            title: '管理',
            description: '建批次、批量开通企业、发团队码与结营转内训。',
          },
        },
      },
      expertRequests: {
        title: '专家咨询',
        actions: {
          view: {
            title: '查看',
            description: '查看获授权的专家咨询申请与引用定版快照。',
          },
          create: {
            title: '发起申请',
            description: '引用已定版成果发起专家咨询申请。',
          },
          handle: {
            title: '受理答复',
            description: '指派专家、预约沟通时间并给出专家意见。',
          },
        },
      },
      guidanceGaps: {
        title: '引导缺口',
        actions: {
          view: {
            title: '查看',
            description: '查看记录的方法论与数字咨询师引导缺口。',
          },
          report: {
            title: '记录缺口',
            description: '在定责过程中上报数字咨询师引导缺口。',
          },
          review: {
            title: '评审发布',
            description: '评审、采纳、驳回或标记引导缺口随版本发布。',
          },
        },
      },
    },
    workflows: {
      refresh: '刷新',
      viewExecutions: '查看执行记录',
      parameterSettings: '流程参数配置',
      parameterHint:
        '流程结构由源码定义以保证门禁可靠性；管理员可在此调整受支持的业务参数，保存后立即生效。',
      saveParameters: '保存参数',
      saving: '正在保存…',
      parametersSaved: '工作流参数已保存',
      readOnlyParameters: '当前账号仅拥有工作流查看权限，无法修改参数。',
      allWorkflows: '全部流程',
      searchPlaceholder: '搜索记录或状态…',
      colWorkflow: '流程',
      colRecord: '业务记录',
      colStatus: '当前阶段',
      colUpdated: '最近更新',
      colInspect: '详情',
      inspectHistory: '查看流转',
      transitionHistory: '状态流转记录',
      noTransitions: '暂无状态流转记录。',
    },
    auth: {
      freeTrial: '免费试用',
      inviteRegister: '邀请码注册',
    },
  },
};

export default zhCN;
