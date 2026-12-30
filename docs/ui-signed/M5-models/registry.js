// 只包含已授权样本的公开字段，由锁定 SDK 和项目模型中心离线导出。
const registrySample={
  "sdk": "19.8.14",
  "roles": [
    {
      "id": "default",
      "section": "chat",
      "cycle": 2
    },
    {
      "id": "smol",
      "section": "chat",
      "cycle": 1
    },
    {
      "id": "slow",
      "section": "chat",
      "cycle": 3
    },
    {
      "id": "vision",
      "section": "chat"
    },
    {
      "id": "plan",
      "section": "chat"
    },
    {
      "id": "commit",
      "section": "chat"
    },
    {
      "id": "tiny",
      "section": "chat"
    },
    {
      "id": "memory",
      "section": "chat"
    },
    {
      "id": "task",
      "section": "chat"
    },
    {
      "id": "advisor",
      "section": "chat"
    },
    {
      "id": "widget",
      "section": "chat"
    },
    {
      "id": "image",
      "section": "kind"
    },
    {
      "id": "web",
      "section": "kind"
    },
    {
      "id": "speech",
      "section": "kind"
    },
    {
      "id": "dictation",
      "section": "kind"
    },
    {
      "id": "judge",
      "section": "kind"
    }
  ],
  "items": [
    {
      "tools": true,
      "kind": "chat",
      "input": [
        "text",
        "image"
      ],
      "maximum": 131072,
      "compact": 690000,
      "intelligence": 43,
      "cost": {
        "input": 0.3,
        "output": 1.2,
        "cacheRead": 0.006,
        "cacheWrite": 0.3
      },
      "id": "flash",
      "selector": "kimi-code/k3.2-flash",
      "title": "Kimi K3.2 Flash",
      "label": "K3.2 Flash",
      "code": "k3.2-flash",
      "provider": "Kimi",
      "capacity": 1048576,
      "image": true,
      "efforts": [
        "auto",
        "low",
        "high",
        "max"
      ],
      "effort": "high",
      "accepted": [
        "default",
        "smol",
        "slow",
        "vision",
        "plan",
        "commit",
        "tiny",
        "memory",
        "task",
        "advisor",
        "widget",
        "judge"
      ],
      "automatic": [],
      "roles": [],
      "desc": "K3.2 Flash · kimi-code",
      "frontier": {
        "price": 0.5249999999999999,
        "label": "K3.2 Flash"
      },
      "sampleCost": 0.0001053,
      "advisorCost": 3.6599999999999995e-05,
      "clamped": {
        "off": "low",
        "medium": "low",
        "xhigh": "high"
      }
    },
    {
      "tools": true,
      "kind": "chat",
      "input": [
        "text",
        "image"
      ],
      "maximum": 131072,
      "compact": 690000,
      "speed": 33,
      "intelligence": 43,
      "cost": {
        "input": 2,
        "output": 10,
        "cacheRead": 0.2,
        "cacheWrite": 2
      },
      "id": "pro",
      "selector": "kimi-code/k3.1-pro",
      "title": "Kimi K3.1 Pro",
      "label": "K3.1 Pro",
      "code": "k3.1-pro",
      "provider": "Kimi",
      "capacity": 1048576,
      "image": true,
      "efforts": [
        "auto",
        "low",
        "high",
        "max"
      ],
      "effort": "high",
      "accepted": [
        "default",
        "smol",
        "slow",
        "vision",
        "plan",
        "commit",
        "tiny",
        "memory",
        "task",
        "advisor",
        "widget",
        "judge"
      ],
      "automatic": [
        "slow",
        "advisor"
      ],
      "roles": [],
      "desc": "K3.1 Pro · kimi-code",
      "frontier": {
        "price": 4,
        "label": "K3.1 Pro"
      },
      "sampleCost": 0.000786,
      "advisorCost": 0.00027800000000000004,
      "clamped": {
        "off": "low",
        "medium": "low",
        "xhigh": "high"
      }
    },
    {
      "tools": true,
      "kind": "chat",
      "input": [
        "text",
        "image"
      ],
      "maximum": 128000,
      "compact": 340000,
      "speed": 182,
      "cost": {
        "input": 0.75,
        "output": 4.5,
        "cacheRead": 0.075,
        "cacheWrite": 0
      },
      "id": "mini",
      "selector": "openai/gpt-5.4-mini",
      "title": "GPT-5.4 mini",
      "label": "GPT-5.4 mini",
      "code": "gpt-5.4-mini",
      "provider": "OpenAI",
      "capacity": 400000,
      "image": true,
      "efforts": [
        "auto",
        "off",
        "low",
        "medium",
        "high",
        "xhigh"
      ],
      "effort": "high",
      "accepted": [
        "default",
        "smol",
        "slow",
        "vision",
        "plan",
        "commit",
        "tiny",
        "memory",
        "task",
        "advisor",
        "widget",
        "web",
        "judge"
      ],
      "automatic": [
        "smol",
        "tiny",
        "memory",
        "widget",
        "judge"
      ],
      "roles": [],
      "desc": "GPT-5.4 mini · openai",
      "sampleCost": 0.00032625000000000004,
      "advisorCost": 0.000117,
      "clamped": {
        "max": "xhigh"
      }
    },
    {
      "tools": true,
      "kind": "chat",
      "input": [
        "text",
        "image"
      ],
      "maximum": 32768,
      "compact": 690000,
      "speed": 167,
      "cost": {
        "input": 0.1,
        "output": 0.4,
        "cacheRead": 0.025,
        "cacheWrite": 0
      },
      "id": "nano",
      "selector": "openai/gpt-4.1-nano",
      "title": "GPT-4.1 nano",
      "label": "GPT-4.1 nano",
      "code": "gpt-4.1-nano",
      "provider": "OpenAI",
      "capacity": 1047576,
      "image": true,
      "efforts": [],
      "accepted": [
        "default",
        "smol",
        "slow",
        "vision",
        "plan",
        "commit",
        "tiny",
        "memory",
        "task",
        "advisor",
        "widget",
        "judge"
      ],
      "automatic": [],
      "roles": [],
      "desc": "GPT-4.1 nano · openai",
      "sampleCost": 3.51e-05,
      "advisorCost": 1.2200000000000002e-05,
      "clamped": {}
    },
    {
      "tools": true,
      "kind": "chat",
      "input": [
        "text"
      ],
      "maximum": 8192,
      "compact": 6964,
      "cost": {
        "input": 30,
        "output": 60,
        "cacheRead": 0,
        "cacheWrite": 0
      },
      "id": "text",
      "selector": "openai/gpt-4",
      "title": "GPT-4",
      "label": "GPT-4",
      "code": "gpt-4",
      "provider": "OpenAI",
      "capacity": 8192,
      "image": false,
      "efforts": [],
      "accepted": [
        "default",
        "smol",
        "slow",
        "vision",
        "plan",
        "commit",
        "tiny",
        "memory",
        "task",
        "advisor",
        "widget",
        "judge"
      ],
      "automatic": [],
      "roles": [],
      "desc": "GPT-4 · openai",
      "sampleCost": 0.00801,
      "advisorCost": 0.00264,
      "clamped": {}
    }
  ]
};

// 经脱敏的测试域授权，登录方式和项目预置身份分开。只有样例身份，没有任何密钥。
const sampleAccounts=[
  {id:"a1",provider:"Kimi",login:"kimi-code",name:"个人示例",kind:"device",label:"设备码",endpoint:"默认服务",state:"ready",priority:90,reserve:15},
  {id:"a2",provider:"Kimi",login:"kimi-code",name:"团队示例",kind:"device",label:"设备码",endpoint:"默认服务",state:"ready",priority:80,reserve:15},
  {id:"a3",provider:"OpenAI",name:"项目示例",kind:"key",label:"项目预置",endpoint:"默认服务",state:"ready",priority:70,reserve:15}
];
