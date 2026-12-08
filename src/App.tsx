import React, { useState, useEffect } from 'react';
import { ConfigProvider, theme } from 'antd';
import Header from './components/layout/Header';
import Sidebar from './components/layout/Sidebar';
import Dashboard from './pages/Dashboard';
import OIMonitoring from './pages/OIMonitoring';
import BreakoutSignals from './pages/BreakoutSignals';
import SystemStatus from './pages/SystemStatus';
import KlineChart from './pages/KlineChart';
import SymbolConfig from './pages/SymbolConfig';
// 量化交易模块
import QuantDashboard from './quantitative/pages/QuantDashboard';
import StrategyManage from './quantitative/pages/StrategyManage';
import BacktestLab from './quantitative/pages/BacktestLab';
import TradeAnalysis from './quantitative/pages/TradeAnalysis';
import PositionMonitor from './quantitative/pages/PositionMonitor';
import RiskManagement from './quantitative/pages/RiskManagement';
import QuantSignalMonitor from './quantitative/pages/SignalMonitor';
import SignalMonitor from './pages/SignalMonitor';
import VolumeMonitor from './pages/VolumeMonitor';
import PatternScan from './pages/PatternScan';
import TrendFollow from './pages/TrendFollow';
import Ema20Push from './pages/Ema20Push';
import TradeJournal from './pages/TradeJournal';
import KlineReplay from './pages/KlineReplay';
import ChanAnalysis from './pages/ChanAnalysis';
import LiveMarket from './pages/LiveMarket';
import LiveTerminal from './pages/LiveTerminal';
import PaperTrading from './pages/PaperTrading';
import GeminiPaper from './pages/GeminiPaper';
import AStockPicks from './pages/AStockPicks';
import WatchPool from './pages/WatchPool';
import MarketSentiment from './pages/MarketSentiment';
import FactorResearch from './pages/FactorResearch';
// 链上数据模块
import PotentialTokens from './pages/PotentialTokens';
import MonitorTokens from './pages/MonitorTokens';
import DeletedTokens from './pages/DeletedTokens';
import BlockchainCharts from './pages/BlockchainCharts';
import BlockchainStats from './pages/BlockchainStats';
import TokenAnalysis from './pages/TokenAnalysis';
import TaskManagement from './pages/TaskManagement';

function App() {
  const [isDark, setIsDark] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [currentPage, setCurrentPage] = useState('dashboard');

  useEffect(() => {
    // 检查本地存储中的主题设置
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark') {
      setIsDark(true);
      document.documentElement.classList.add('dark');
    }

    // 检查系统偏好
    if (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      setIsDark(true);
      document.documentElement.classList.add('dark');
    }

    // 检查侧边栏折叠状态
    const savedSidebarState = localStorage.getItem('sidebarCollapsed');
    if (savedSidebarState === 'true') {
      setIsSidebarCollapsed(true);
    }

    // 响应式处理
    const handleResize = () => {
      const mobile = window.innerWidth <= 1024;
      setIsMobile(mobile);
      if (mobile) {
        setIsSidebarOpen(false);
      }
    };

    // 初始检查
    handleResize();

    // 处理URL hash变化
    const handleHashChange = () => {
      const fullHash = window.location.hash.slice(1);
      // 分离路由名称和查询参数（例如：token-analysis?symbol=BTC）
      const hash = fullHash.split('?')[0];

      if (hash === 'dashboard') {
        setCurrentPage('dashboard');
      } else if (hash === 'oi-monitoring') {
        setCurrentPage('oi-monitoring');
      } else if (hash === 'breakout-signals') {
        setCurrentPage('breakout-signals');
      } else if (hash === 'system-status') {
        setCurrentPage('system-status');
      } else if (hash === 'kline-chart') {
        setCurrentPage('kline-chart');
      } else if (hash === 'symbol-config') {
        setCurrentPage('symbol-config');
      } else if (hash === 'quant') {
        setCurrentPage('quant');
      } else if (hash === 'quant-strategies') {
        setCurrentPage('quant-strategies');
      } else if (hash === 'quant-backtest') {
        setCurrentPage('quant-backtest');
      } else if (hash === 'quant-trades') {
        setCurrentPage('quant-trades');
      } else if (hash === 'quant-positions') {
        setCurrentPage('quant-positions');
      } else if (hash === 'quant-risk') {
        setCurrentPage('quant-risk');
      } else if (hash === 'quant-signals') {
        setCurrentPage('quant-signals');
      } else if (hash === 'signal-monitor') {
        setCurrentPage('signal-monitor');
      } else if (hash === 'volume-monitor') {
        setCurrentPage('volume-monitor');
      } else if (hash === 'pattern-scan') {
        setCurrentPage('pattern-scan');
      } else if (hash === 'trend-follow') {
        setCurrentPage('trend-follow');
      } else if (hash === 'ema20-push') {
        setCurrentPage('ema20-push');
      } else if (hash === 'trade-journal') {
        setCurrentPage('trade-journal');
      } else if (hash === 'kline-replay') {
        setCurrentPage('kline-replay');
      } else if (hash === 'chan-analysis') {
        setCurrentPage('chan-analysis');
      } else if (hash === 'live-market') {
        setCurrentPage('live-market');
      } else if (hash === 'live-terminal') {
        setCurrentPage('live-terminal');
      } else if (hash === 'paper-trading') {
        setCurrentPage('paper-trading');
      } else if (hash === 'gemini-paper') {
        setCurrentPage('gemini-paper');
      } else if (hash === 'astock-picks') {
        setCurrentPage('astock-picks');
      } else if (hash === 'watch-pool') {
        setCurrentPage('watch-pool');
      } else if (hash === 'factor-research') {
        setCurrentPage('factor-research');
      } else if (hash === 'market-sentiment') {
        setCurrentPage('market-sentiment');
      } else if (hash === 'potential-tokens') {
        setCurrentPage('potential-tokens');
      } else if (hash === 'monitor-tokens') {
        setCurrentPage('monitor-tokens');
      } else if (hash === 'deleted-tokens') {
        setCurrentPage('deleted-tokens');
      } else if (hash === 'blockchain-charts') {
        setCurrentPage('blockchain-charts');
      } else if (hash === 'blockchain-stats') {
        setCurrentPage('blockchain-stats');
      } else if (hash === 'token-analysis') {
        setCurrentPage('token-analysis');
      } else if (hash === 'task-management') {
        setCurrentPage('task-management');
      } else {
        setCurrentPage('dashboard');
      }
    };

    // 初始路由检查
    handleHashChange();

    window.addEventListener('resize', handleResize);
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  const handleThemeToggle = () => {
    const newTheme = !isDark;
    setIsDark(newTheme);

    if (newTheme) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  };

  const handleSidebarToggle = () => {
    if (isMobile) {
      setIsSidebarOpen(!isSidebarOpen);
    }
  };

  const handleSidebarCollapse = () => {
    const newCollapsed = !isSidebarCollapsed;
    setIsSidebarCollapsed(newCollapsed);
    localStorage.setItem('sidebarCollapsed', newCollapsed.toString());
  };

  const handleSidebarClose = () => {
    setIsSidebarOpen(false);
  };

  const renderCurrentPage = () => {
    switch (currentPage) {
      case 'oi-monitoring':
        return <OIMonitoring />;
      case 'breakout-signals':
        return <BreakoutSignals isSidebarCollapsed={isSidebarCollapsed} />;
      case 'system-status':
        return <SystemStatus />;
      case 'kline-chart':
        return <KlineChart />;
      case 'symbol-config':
        return <SymbolConfig />;
      // 量化交易模块页面
      case 'quant':
        return <QuantDashboard isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-strategies':
        return <StrategyManage isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-backtest':
        return <BacktestLab isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-trades':
        return <TradeAnalysis isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-positions':
        return <PositionMonitor isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-risk':
        return <RiskManagement isSidebarCollapsed={isSidebarCollapsed} />;
      case 'quant-signals':
        return <QuantSignalMonitor isSidebarCollapsed={isSidebarCollapsed} />;
      case 'signal-monitor':
        return <SignalMonitor isSidebarCollapsed={isSidebarCollapsed} />;
      case 'volume-monitor':
        return <VolumeMonitor isSidebarCollapsed={isSidebarCollapsed} />;
      case 'pattern-scan':
        return <PatternScan isSidebarCollapsed={isSidebarCollapsed} />;
      case 'ema20-push':
        return <Ema20Push isSidebarCollapsed={isSidebarCollapsed} />;
      case 'trend-follow':
        return <TrendFollow isSidebarCollapsed={isSidebarCollapsed} />;
      case 'trade-journal':
        return <TradeJournal isSidebarCollapsed={isSidebarCollapsed} />;
      case 'kline-replay':
        return <KlineReplay isSidebarCollapsed={isSidebarCollapsed} />;
      case 'chan-analysis':
        return <ChanAnalysis isSidebarCollapsed={isSidebarCollapsed} />;
      case 'live-market':
        return <LiveMarket isSidebarCollapsed={isSidebarCollapsed} />;
      case 'paper-trading':
        return <PaperTrading isSidebarCollapsed={isSidebarCollapsed} />;
      case 'gemini-paper':
        return <GeminiPaper />;
      case 'astock-picks':
        return <AStockPicks isSidebarCollapsed={isSidebarCollapsed} />;
      case 'watch-pool':
        return <WatchPool isSidebarCollapsed={isSidebarCollapsed} />;
      case 'market-sentiment':
        return <MarketSentiment isSidebarCollapsed={isSidebarCollapsed} />;
      case 'factor-research':
        return <FactorResearch />;
      // 链上数据模块页面
      case 'potential-tokens':
        return <PotentialTokens isSidebarCollapsed={isSidebarCollapsed} />;
      case 'monitor-tokens':
        return <MonitorTokens isSidebarCollapsed={isSidebarCollapsed} />;
      case 'deleted-tokens':
        return <DeletedTokens isSidebarCollapsed={isSidebarCollapsed} />;
      case 'blockchain-charts':
        return <BlockchainCharts />;
      case 'blockchain-stats':
        return <BlockchainStats />;
      case 'token-analysis':
        return <TokenAnalysis isSidebarCollapsed={isSidebarCollapsed} />;
      case 'task-management':
        return <TaskManagement isSidebarCollapsed={isSidebarCollapsed} />;
      default:
        return <Dashboard isSidebarCollapsed={isSidebarCollapsed} />;
    }
  };

  if (currentPage === 'live-terminal') {
    return (
      <ConfigProvider
        theme={{
          algorithm: theme.darkAlgorithm,
          token: {
            colorBgBase: '#0b0e14',
            colorBgContainer: '#111621',
            colorBorder: '#1e2636',
            colorPrimary: '#38bdf8',
          },
        }}
      >
        <LiveTerminal />
      </ConfigProvider>
    );
  }

  return (
    <ConfigProvider
      theme={{
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      }}
    >
      <div className="app">
        <Header
          isDark={isDark}
          onThemeToggle={handleThemeToggle}
        />

        <Sidebar
          isOpen={isSidebarOpen}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={handleSidebarCollapse}
          onClose={handleSidebarClose}
        />

        <main className={isSidebarCollapsed ? 'sidebarCollapsed' : ''}>
          {renderCurrentPage()}
        </main>

      {/* 移动端侧边栏触发器 */}
      {isMobile && (
        <button
          onClick={handleSidebarToggle}
          style={{
            position: 'fixed',
            bottom: '2rem',
            right: '2rem',
            width: '3.5rem',
            height: '3.5rem',
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
            color: 'white',
            border: 'none',
            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
            cursor: 'pointer',
            zIndex: 1000,
            fontSize: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'all 0.3s ease'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'scale(1.1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'scale(1)';
          }}
        >
          📊
        </button>
      )}
      </div>
    </ConfigProvider>
  );
}

export default App;
