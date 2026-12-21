import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from "react";

import * as XLSX from "xlsx";

import Contas, { CHAVE_CONTAS, type Conta } from "./Contas";
import Relatorios from "./Relatorios";
import Cadastros from "./Cadastros";
import Professores, {
  type PagamentoProfessorFinanceiro,
} from "./Professores";
import Secretaria, {
  type RecebimentoCaixa,
} from "./Secretaria";
import Documentos from "./Documentos";
import Inicio from "./Inicio";
import Nuvem from "./Nuvem";
import Academico from "./Academico";
import Presenca from "./Presenca";
import GestaoFinanceira from "./GestaoFinanceira";
import CompromissosMensais, {
  type PagamentoCompromisso,
} from "./CompromissosMensais";
import DespesasPessoais, { type DespesaPessoal } from "./DespesasPessoais";
import Investimentos, {
  carregarInvestimentos,
  EVENTO_INVESTIMENTOS,
  type Investimento,
} from "./Investimentos";
import { normalizarListaUnidades, normalizarUnidade } from "./utils/unidades";
import {
  TelaLogin,
  TelaLoginOnline,
  Usuarios,
  carregarSessao,
  carregarUsuarioOnline,
  encerrarSessaoOnline,
  podeAcessar,
  type UsuarioSessao,
} from "./Acesso";
import {
  supabaseConfigurado,
} from "./lib/supabase";
import {
  EVENTO_SINCRONIZACAO_REMOTA,
  carregarLancamentosEstruturados,
  iniciarSincronizacaoAutomatica,
  prepararSincronizacaoInicial,
} from "./servicos/sincronizacaoAutomatica";
import {
  CHAVE_CAIXA,
  EVENTO_CAIXA_ATUALIZADO,
  mensagemCaixaFechado,
  registrarMovimentoCaixa,
  usuarioPodeMovimentar,
  type SessaoCaixaOperacional,
} from "./servicos/caixaOperacional";
import { calcularTaxaCartao } from "./servicos/taxasCartao";
import {
  carregarContasEstruturadas,
  registrarEstornoBaixaEstruturada,
  salvarContaEstruturada,
} from "./servicos/contasEstruturadas";

import Configuracoes, {
  carregarConfiguracoes,
  type ConfiguracoesFinanceiras,
} from "./Configuracoes";

/* =========================================================
   TIPOS
========================================================= */

type Lancamento = {
  id: string;

  dia: string;

  data: string;

  competencia: string;

  descricao: string;

  tipoEntrada: string;

  tipoSaida: string;

  formaPagamento: string;

  entrada: number;

  saida: number;

  unidade: string;

  origem?: "manual" | "excel";
  usuarioResponsavelId?: string;
  usuarioResponsavelNome?: string;
  caixaId?: string;
  movimentoCaixaId?: string;
  operacaoAdministrativa?: boolean;
  estornoDeId?: string;
  motivoEstorno?: string;
  estornadoEm?: string;
  contaId?: string;
  taxaCartao?: number;
  valorLiquidoCartao?: number;
  parcelasCartao?: number;
  classificacaoFinanceira?: "empresarial" | "pessoal";
  reclassificadoPorId?: string;
  reclassificadoPorNome?: string;
  reclassificadoEm?: string;
  motivoReclassificacao?: string;
  historicoEdicoes?: Array<{
    dataHora: string;
    usuarioId: string;
    usuarioNome: string;
    dadosAnteriores: {
      data: string;
      descricao: string;
      valor: number;
      tipoEntrada: string;
      tipoSaida: string;
      formaPagamento: string;
      unidade: string;
    };
  }>;
};

const carregarDespesasPessoais =
  (): DespesaPessoal[] => {
    try {
      return JSON.parse(
        localStorage.getItem(
          "financeiro-cedep-despesas-pessoais"
        ) ?? "[]"
      );
    } catch {
      return [];
    }
  };

type ImportacaoSalva = {
  nomeArquivo: string;

  dataImportacao: string;
};

type FormularioLancamento = {
  data: string;

  descricao: string;

  valor: string;

  tipoEntrada: string;

  tipoSaida: string;

  formaPagamento: string;

  parcelasCartao: number;

  unidade: string;
};

type ResumoBanco = {
  chave: string;

  nome: string;

  entradas: number;

  entradasPix: number;

  entradasCartao: number;

  saidas: number;

  saidasPessoais: number;

  investimentos: number;

  aportesInvestimentos: number;

  resgatesInvestimentos: number;

  saldo: number;

  quantidade: number;
};

type PontoFluxo = {
  chave: string;

  rotulo: string;

  entradas: number;

  saidas: number;
};

/* =========================================================
   CHAVES DE SALVAMENTO
========================================================= */

const CHAVE_LANCAMENTOS =
  "financeiro-cedep-lancamentos";

const CHAVE_IMPORTACOES =
  "financeiro-cedep-importacoes";

/* =========================================================
   FUNÇÕES DE DATA
========================================================= */

const hojeISO = () => {
  const hoje = new Date();

  const ano = hoje.getFullYear();

  const mes = String(
    hoje.getMonth() + 1
  ).padStart(2, "0");

  const dia = String(
    hoje.getDate()
  ).padStart(2, "0");

  return `${ano}-${mes}-${dia}`;
};

const competenciaDaData = (
  data: string
) => {
  if (!data) {
    return "";
  }

  const partes = data.split("-");

  if (partes.length !== 3) {
    return "";
  }

  return `${partes[1]}/${partes[0]}`;
};

const diaDaData = (
  data: string
) => {
  if (!data) {
    return "";
  }

  return (
    data.split("-")[2] || ""
  );
};

const dataLocalDoMovimento = (dataHora: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(dataHora));

const reconciliarMovimentosDoCaixa = (
  atuais: Lancamento[],
  sessoes: SessaoCaixaOperacional[]
) => {
  const reconciliados = [...atuais];
  const movimentos = sessoes.flatMap((sessao) =>
    (sessao.movimentos ?? []).map((movimento) => ({
      movimento,
      caixaId: sessao.id,
      unidade: sessao.unidade,
    }))
  );
  const movimentosEstornados = new Set(
    movimentos
      .filter(({ movimento }) =>
        movimento.natureza === "estorno_entrada" ||
        movimento.natureza === "estorno_saida"
      )
      .map(({ movimento }) => movimento.estornoDeId)
      .filter(Boolean)
  );

  movimentos.forEach(({ movimento, caixaId, unidade }) => {
    if (
      !["entrada", "saida"].includes(movimento.natureza) ||
      movimentosEstornados.has(movimento.id)
    ) {
      return;
    }

    const data = dataLocalDoMovimento(movimento.dataHora);
    const valor = Number(movimento.valor ?? 0);
    const descricao = movimento.descricao.trim();
    const descricaoNormalizada = descricao.toLocaleLowerCase("pt-BR");
    const alunoNormalizado = (movimento.alunoNome ?? "")
      .trim()
      .toLocaleLowerCase("pt-BR");

    const indiceExistente = reconciliados.findIndex((lancamento) => {
      if (lancamento.movimentoCaixaId === movimento.id) return true;
      if (
        lancamento.data !== data ||
        Boolean(lancamento.estornadoEm) ||
        Math.abs(
          (movimento.natureza === "entrada"
            ? Number(lancamento.entrada)
            : Number(lancamento.saida)) - valor
        ) > 0.001
      ) {
        return false;
      }
      const descricaoLancamento = lancamento.descricao
        .trim()
        .toLocaleLowerCase("pt-BR");
      return (
        descricaoLancamento === descricaoNormalizada ||
        Boolean(alunoNormalizado && descricaoLancamento.includes(alunoNormalizado))
      );
    });

    if (indiceExistente >= 0) {
      const existente =
        reconciliados[indiceExistente];
      const unidadeMovimento =
        normalizarUnidade(
          movimento.unidade ||
            unidade
        );

      if (
        !existente.movimentoCaixaId ||
        normalizarUnidade(
          existente.unidade
        ) !== unidadeMovimento
      ) {
        reconciliados[indiceExistente] = {
          ...existente,
          unidade:
            unidadeMovimento,
          caixaId,
          movimentoCaixaId:
            movimento.id,
        };
      }
      return;
    }

    reconciliados.push({
      id: `recuperado-caixa-${movimento.id}`,
      dia: diaDaData(data),
      data,
      competencia: competenciaDaData(data),
      descricao,
      tipoEntrada:
        movimento.natureza === "entrada"
          ? movimento.tipoEntrada ||
            (["mensalidade", "conta_receber", "secretaria"].includes(movimento.origem)
              ? "Mensalidade"
              : "Receita")
          : "",
      tipoSaida:
        movimento.natureza === "saida"
          ? movimento.tipoSaida ||
            (movimento.origem === "taxa_cartao" ? "Taxas de cartão" : "Despesa")
          : "",
      formaPagamento: movimento.formaPagamento,
      entrada: movimento.natureza === "entrada" ? valor : 0,
      saida: movimento.natureza === "saida" ? valor : 0,
      unidade: normalizarUnidade(
        movimento.unidade ||
          unidade
      ),
      origem: "manual",
      usuarioResponsavelId: movimento.usuarioId,
      usuarioResponsavelNome: movimento.usuarioNome,
      caixaId,
      movimentoCaixaId: movimento.id,
      contaId:
        ["conta_receber", "conta_pagar"].includes(movimento.origem)
          ? movimento.origemId
          : undefined,
      parcelasCartao: movimento.parcelasCartao,
      taxaCartao: movimento.taxaCartao,
      valorLiquidoCartao: movimento.valorLiquido,
    });
  });

  const canonicos: Lancamento[] = [];
  reconciliados.forEach((item) => {
    if (!item.movimentoCaixaId) {
      canonicos.push(item);
      return;
    }
    const indice = canonicos.findIndex(
      (existente) => existente.movimentoCaixaId === item.movimentoCaixaId
    );
    if (indice < 0) {
      canonicos.push(item);
      return;
    }
    const existenteRecuperado = canonicos[indice].id.startsWith("recuperado-caixa-");
    const itemRecuperado = item.id.startsWith("recuperado-caixa-");
    if (existenteRecuperado && !itemRecuperado) {
      canonicos[indice] = item;
    }
  });

  const mudou =
    canonicos.length !== atuais.length ||
    canonicos.some(
      (item, indice) =>
        item.id !== atuais[indice]?.id ||
        item.movimentoCaixaId !== atuais[indice]?.movimentoCaixaId
    );
  return mudou ? canonicos : atuais;
};

const mesclarLancamentosSemDuplicarMovimento = (
  atuais: Lancamento[],
  novos: Lancamento[]
) =>
  novos.reduce((resultado, novo) => {
    let preparado = novo.movimentoCaixaId
      ? resultado.filter(
          (item) =>
            item.movimentoCaixaId !== novo.movimentoCaixaId ||
            item.id === novo.id
        )
      : resultado;

    const indice = preparado.findIndex((item) => item.id === novo.id);
    if (indice >= 0) {
      preparado = preparado.map((item, posicao) =>
        posicao === indice ? novo : item
      );
      return preparado;
    }
    return [...preparado, novo];
  }, atuais);

const ordenarLancamentosPorDataEfetiva = (
  itens: Lancamento[]
) =>
  [...itens].sort((a, b) => {
    const comparacaoData =
      (b.data || "").localeCompare(
        a.data || ""
      );

    if (comparacaoData !== 0) {
      return comparacaoData;
    }

    return b.id.localeCompare(
      a.id,
      "pt-BR"
    );
  });

/* =========================================================
   IDENTIFICAR MÊS E ANO DO ARQUIVO
========================================================= */

const detectarMesAnoArquivo = (
  nomeArquivo: string
) => {
  const meses: Record<
    string,
    string
  > = {
    JANEIRO: "01",
    FEVEREIRO: "02",
    MARCO: "03",
    ABRIL: "04",
    MAIO: "05",
    JUNHO: "06",
    JULHO: "07",
    AGOSTO: "08",
    SETEMBRO: "09",
    OUTUBRO: "10",
    NOVEMBRO: "11",
    DEZEMBRO: "12",
  };

  const nomeNormalizado =
    nomeArquivo
      .toUpperCase()
      .normalize("NFD")
      .replace(
        /[\u0300-\u036f]/g,
        ""
      );

  let mesEncontrado = "";

  for (
    const [
      nomeMes,
      numeroMes,
    ] of Object.entries(meses)
  ) {
    if (
      nomeNormalizado.includes(
        nomeMes
      )
    ) {
      mesEncontrado =
        numeroMes;

      break;
    }
  }

  const anoEncontrado =
    nomeNormalizado.match(
      /\b(20\d{2})\b/
    )?.[1] || "";

  return {
    mes: mesEncontrado,

    ano: anoEncontrado,
  };
};

const normalizarTextoImportacao = (valor: string) =>
  String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("pt-BR");

const chaveComparacaoImportacao = (lancamento: Lancamento) =>
  [
    lancamento.data,
    normalizarTextoImportacao(lancamento.descricao),
    normalizarTextoImportacao(lancamento.tipoEntrada),
    normalizarTextoImportacao(lancamento.tipoSaida),
    normalizarTextoImportacao(lancamento.formaPagamento),
    Number(lancamento.entrada || 0).toFixed(2),
    Number(lancamento.saida || 0).toFixed(2),
    normalizarTextoImportacao(lancamento.unidade),
  ].join("|");

const filtrarSomenteLancamentosAusentes = (
  existentes: Lancamento[],
  encontrados: Lancamento[]
) => {
  const quantidadesExistentes = new Map<string, number>();

  existentes.forEach((lancamento) => {
    const chave = chaveComparacaoImportacao(lancamento);
    quantidadesExistentes.set(
      chave,
      (quantidadesExistentes.get(chave) ?? 0) + 1
    );
  });

  return encontrados.filter((lancamento) => {
    const chave = chaveComparacaoImportacao(lancamento);
    const quantidadeDisponivel = quantidadesExistentes.get(chave) ?? 0;

    if (quantidadeDisponivel > 0) {
      quantidadesExistentes.set(chave, quantidadeDisponivel - 1);
      return false;
    }

    return true;
  });
};

/* =========================================================
   FORMULÁRIO PADRÃO
========================================================= */

const criarFormularioVazio =
  (): FormularioLancamento => ({
    data: hojeISO(),

    descricao: "",

    valor: "",

    tipoEntrada: "",

    tipoSaida: "",

    formaPagamento: "",

    parcelasCartao: 2,

    unidade: "CEDEP",
  });

/* =========================================================
   APP
========================================================= */

const agruparBancoOuCartao = (valor: string) => {
  const texto = valor.trim().replace(/\s+/g, " ") || "Não informado";
  const chave = texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleUpperCase("pt-BR");
  const ehCartao =
    chave.includes("CARTAO") ||
    /(^|\s)C\.?\s*(CREDITO|DEBITO)(\s|$)/.test(chave);
  const ehPixInfinity =
    chave.includes("PIX") &&
    (chave.includes("INFINITY") || chave.includes("MAQUINA"));
  const ehInfinity =
    ehCartao ||
    ehPixInfinity ||
    chave === "INFINITY" ||
    chave === "INFINITY PAY" ||
    chave === "INFINITYPAY";

  if (ehInfinity) {
    return {
      chave: "INFINITY_PAY",
      nome: "INFINITY PAY",
      modalidade: ehCartao ? "Cartão" : ehPixInfinity ? "Pix" : "Outros",
    };
  }

  return {
    chave,
    nome: chave === "NAO INFORMADO" ? "Não informado" : texto.toLocaleUpperCase("pt-BR"),
    modalidade: "Outros",
  };
};

function App() {
  const recarregarUmaVezAposSincronizacao = () => {
    const chave = "financeiro-cedep-recarga-sincronizacao";
    if (sessionStorage.getItem(chave) === "realizada") {
      sessionStorage.removeItem(chave);
      return false;
    }
    sessionStorage.setItem(chave, "realizada");
    window.location.reload();
    return true;
  };

  const [
    usuarioAtual,
    setUsuarioAtual,
  ] =
    useState<UsuarioSessao | null>(
      null
    );
  const [
    verificandoAcesso,
    setVerificandoAcesso,
  ] = useState(true);

  const [
    pagina,
    setPagina,
  ] = useState("Dashboard");
  const [contaReceberInicialId, setContaReceberInicialId] =
    useState<string | null>(null);
  const [contaPagarInicialId, setContaPagarInicialId] = useState<string | null>(null);
  const [ocorrenciaInicialId, setOcorrenciaInicialId] = useState<string | null>(null);

  const [
    menuMobileAberto,
    setMenuMobileAberto,
  ] = useState(false);
  const [quantidadeNotificacoes, setQuantidadeNotificacoes] = useState(0);

  useEffect(() => {
    const fecharComEscape = (
      evento: KeyboardEvent
    ) => {
      if (
        evento.key === "Escape"
      ) {
        setMenuMobileAberto(
          false
        );
      }
    };

    window.addEventListener(
      "keydown",
      fecharComEscape
    );

    return () => {
      window.removeEventListener(
        "keydown",
        fecharComEscape
      );
    };
  }, []);

  useEffect(() => {
    let ativo = true;

    const verificar =
      async () => {
        try {
          const online =
            await carregarUsuarioOnline();

          if (online) {
            const alterou =
              await prepararSincronizacaoInicial(
                online.id,
                online.perfil !==
                  "Consulta",
                online.perfil
              );

            if (alterou && recarregarUmaVezAposSincronizacao()) {
              return;
            }
          }

          if (ativo) {
            setUsuarioAtual(
              online ??
                (!supabaseConfigurado
                  ? carregarSessao()
                  : null)
            );
          }
        } catch {
          if (ativo) {
            setUsuarioAtual(
              null
            );
          }
        } finally {
          if (ativo) {
            setVerificandoAcesso(
              false
            );
          }
        }
      };

    void verificar();

    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    if (
      !usuarioAtual ||
      !supabaseConfigurado
    ) {
      return;
    }

    return iniciarSincronizacaoAutomatica(
      usuarioAtual.id,
      usuarioAtual.perfil !==
        "Consulta",
      usuarioAtual.perfil
    );
  }, [usuarioAtual]);

  const [
    lancamentos,
    setLancamentos,
  ] =
    useState<Lancamento[]>(
      []
    );

  const [
    despesasPessoais,
    setDespesasPessoais,
  ] =
    useState<DespesaPessoal[]>(
      carregarDespesasPessoais
    );

  const [investimentos, setInvestimentos] =
    useState<Investimento[]>(carregarInvestimentos);

  useEffect(() => {
    const atualizarInvestimentos = () =>
      setInvestimentos(carregarInvestimentos());
    window.addEventListener(EVENTO_INVESTIMENTOS, atualizarInvestimentos);
    window.addEventListener(EVENTO_SINCRONIZACAO_REMOTA, atualizarInvestimentos);
    return () => {
      window.removeEventListener(EVENTO_INVESTIMENTOS, atualizarInvestimentos);
      window.removeEventListener(EVENTO_SINCRONIZACAO_REMOTA, atualizarInvestimentos);
    };
  }, []);

  useEffect(() => {
    const atualizar = () =>
      setDespesasPessoais(
        carregarDespesasPessoais()
      );
    window.addEventListener(
      "financeiro-despesas-pessoais-atualizadas",
      atualizar
    );
    return () =>
      window.removeEventListener(
        "financeiro-despesas-pessoais-atualizadas",
        atualizar
      );
  }, []);

  const [
    preVisualizacao,
    setPreVisualizacao,
  ] =
    useState<Lancamento[]>(
      []
    );

  const [
    importacoes,
    setImportacoes,
  ] =
    useState<
      ImportacaoSalva[]
    >([]);

  const [
    arquivoNome,
    setArquivoNome,
  ] = useState("");

  const [
    mensagem,
    setMensagem,
  ] = useState("");

  const [
    carregado,
    setCarregado,
  ] = useState(false);

  const [
    formulario,
    setFormulario,
  ] =
    useState<FormularioLancamento>(
      criarFormularioVazio()
    );

  const [
    lancamentoEditando,
    setLancamentoEditando,
  ] =
    useState<string | null>(
      null
    );

  const [classificacaoEdicao, setClassificacaoEdicao] =
    useState<"empresarial" | "pessoal">("empresarial");

  const [
    busca,
    setBusca,
  ] = useState("");

  const [
    filtroTipo,
    setFiltroTipo,
  ] = useState("Todos");

  const [buscaFinanceira, setBuscaFinanceira] = useState("");
  const [dataInicialFinanceira, setDataInicialFinanceira] = useState("");
  const [dataFinalFinanceira, setDataFinalFinanceira] = useState("");
  const [unidadeFinanceira, setUnidadeFinanceira] = useState("Todas");
  const [pagamentoFinanceiro, setPagamentoFinanceiro] = useState("Todos");

  const [
    paginaLancamentos,
    setPaginaLancamentos,
  ] = useState(1);

  const [
    itensPorPagina,
    setItensPorPagina,
  ] = useState(10);

  const [
    competenciaDashboard,
    setCompetenciaDashboard,
  ] = useState("Todas");

  const [
    valoresDashboardOcultos,
    setValoresDashboardOcultos,
  ] = useState(false);

  const [
    bancoSelecionado,
    setBancoSelecionado,
  ] =
    useState<string | null>(
      null
    );

  const [competenciaBancos, setCompetenciaBancos] = useState("Todas");
  const [dataInicialBancos, setDataInicialBancos] = useState("");
  const [dataFinalBancos, setDataFinalBancos] = useState("");
  const [unidadeBancos, setUnidadeBancos] = useState("Todas");

  const [
    configuracoes,
    setConfiguracoes,
  ] =
    useState<ConfiguracoesFinanceiras>(
      carregarConfiguracoes()
    );

  /* =======================================================
     ATUALIZAR LISTAS DE CONFIGURAÇÃO
  ======================================================= */

  useEffect(() => {
    const atualizarConfiguracoes =
      () => {
        setConfiguracoes(
          carregarConfiguracoes()
        );
      };

    window.addEventListener(
      "financeiro-config-atualizada",
      atualizarConfiguracoes
    );

    return () => {
      window.removeEventListener(
        "financeiro-config-atualizada",
        atualizarConfiguracoes
      );
    };
  }, []);

  /* =======================================================
     CARREGAR DADOS SALVOS
  ======================================================= */

  useEffect(() => {
    try {
      const dadosLancamentos =
        localStorage.getItem(
          CHAVE_LANCAMENTOS
        );

      const dadosImportacoes =
        localStorage.getItem(
          CHAVE_IMPORTACOES
        );

      if (dadosLancamentos) {
        const dadosAntigos =
          JSON.parse(
            dadosLancamentos
          ) as Lancamento[];

        /*
          MIGRAÇÃO AUTOMÁTICA

          Os lançamentos antigos,
          sem data e competência,
          são considerados Junho/2026.

          Os lançamentos que já têm
          data não são alterados.
        */

        const dadosCorrigidos =
          dadosAntigos.map(
            (item) => {
              if (
                item.data &&
                item.competencia
              ) {
                return item;
              }

              if (
                item.dia &&
                /^(0[1-9]|[12][0-9]|3[01])$/.test(
                  item.dia
                )
              ) {
                return {
                  ...item,

                  data:
                    `2026-06-${item.dia}`,

                  competencia:
                    "06/2026",
                };
              }

              return {
                ...item,

                data:
                  item.data || "",

                competencia:
                  item.competencia ||
                  "",
              };
            }
          );

        setLancamentos(
          dadosCorrigidos.map((item) => ({
            ...item,
            unidade: normalizarUnidade(item.unidade || ""),
          }))
        );
      }

      if (dadosImportacoes) {
        setImportacoes(
          JSON.parse(
            dadosImportacoes
          )
        );
      }
    } catch (erro) {
      console.error(
        "Erro ao carregar dados:",
        erro
      );
    } finally {
      setCarregado(true);
    }
  }, []);

  useEffect(() => {
    if (!carregado || !usuarioAtual) return;

    let ativo = true;
    const conciliarRecebimentos = async () => {
      try {
        const contas = await carregarContasEstruturadas();
        if (!ativo || !contas) return;

        const baixadas = contas.filter(
          (conta) =>
            Boolean(conta.dataBaixa) &&
            Number(conta.valorPago ?? 0) > 0 &&
            ["Pago", "Recebido", "Parcial"].includes(conta.status)
        );

        setLancamentos((atuais) => {
          const reconciliados = [...atuais];

          baixadas.forEach((conta) => {
            const valorPago = Number(conta.valorPago ?? 0);
            const dataBaixa = conta.dataBaixa as string;
            const descricaoNormalizada = conta.descricao.trim().toLocaleLowerCase("pt-BR");
            const indiceEquivalente = reconciliados.findIndex(
              (lancamento) =>
                lancamento.data === dataBaixa &&
                lancamento.descricao.trim().toLocaleLowerCase("pt-BR") === descricaoNormalizada &&
                !lancamento.estornoDeId &&
                (
                  conta.tipo === "receber"
                    ? Math.abs(lancamento.entrada - valorPago) < 0.01
                    : Math.abs(lancamento.saida - valorPago) < 0.01
                )
            );

            if (reconciliados.some((lancamento) => lancamento.contaId === conta.id)) {
              return;
            }

            if (indiceEquivalente >= 0) {
              reconciliados[indiceEquivalente] = {
                ...reconciliados[indiceEquivalente],
                contaId: conta.id,
              };
              return;
            }

            if (conta.tipo === "receber") {
              reconciliados.push({
                id: `baixa-${conta.id}`,
                dia: diaDaData(dataBaixa),
                data: dataBaixa,
                competencia: competenciaDaData(dataBaixa),
                descricao: conta.descricao,
                tipoEntrada: conta.categoria || "Conta Recebida",
                tipoSaida: "",
                formaPagamento: conta.formaPagamentoBaixa || conta.banco,
                entrada: valorPago,
                saida: 0,
                unidade: conta.unidade,
                origem: "manual",
                contaId: conta.id,
                parcelasCartao: conta.parcelasCartao,
                taxaCartao: conta.taxaCartao,
                valorLiquidoCartao: conta.valorLiquidoCartao,
              });
              return;
            }

            const detalhe = ((conta as Conta & { detalhamento?: Record<string, unknown> }).detalhamento ?? {});
            const componentesProfessor =
              conta.origem === "professor"
                ? [
                    ["aulas", "Aulas de professor"],
                    ["combustivel", "Combustível"],
                    ["pedagio", "Pedágio"],
                    ["extras", "Atividade extra de professor"],
                  ].map(([campo, categoria]) => ({
                    campo,
                    categoria,
                    valor: Number(detalhe[campo] ?? 0),
                  })).filter((item) => item.valor > 0)
                : [];

            if (componentesProfessor.length > 0) {
              componentesProfessor.forEach((componente) => {
                reconciliados.push({
                  id: `baixa-${conta.id}-${componente.campo}`,
                  dia: diaDaData(dataBaixa),
                  data: dataBaixa,
                  competencia: competenciaDaData(dataBaixa),
                  descricao: `${conta.descricao} - ${componente.categoria}`,
                  tipoEntrada: "",
                  tipoSaida: componente.categoria,
                  formaPagamento: conta.formaPagamentoBaixa || conta.banco,
                  entrada: 0,
                  saida: componente.valor,
                  unidade: conta.unidade,
                  origem: "manual",
                  contaId: conta.id,
                });
              });
              return;
            }

            reconciliados.push({
              id: `baixa-${conta.id}`,
              dia: diaDaData(dataBaixa),
              data: dataBaixa,
              competencia: competenciaDaData(dataBaixa),
              descricao: conta.descricao,
              tipoEntrada: "",
              tipoSaida: conta.categoria || "Conta Paga",
              formaPagamento: conta.formaPagamentoBaixa || conta.banco,
              entrada: 0,
              saida: valorPago,
              unidade: conta.unidade,
              origem: "manual",
              contaId: conta.id,
            });
          });

          return JSON.stringify(reconciliados) === JSON.stringify(atuais)
            ? atuais
            : reconciliados;
        });
      } catch (erro) {
        console.error("Não foi possível conciliar contas baixadas com Receitas e Despesas:", erro);
      }
    };

    void conciliarRecebimentos();
    window.addEventListener("financeiro-contas-atualizadas", conciliarRecebimentos);
    return () => {
      ativo = false;
      window.removeEventListener("financeiro-contas-atualizadas", conciliarRecebimentos);
    };
  }, [carregado, usuarioAtual]);

  useEffect(() => {
    if (!carregado || !usuarioAtual) return;

    const conciliarCaixaLocal = () => {
      try {
        const bruto = localStorage.getItem(CHAVE_CAIXA);
        if (!bruto) return;
        const dados = JSON.parse(bruto) as { sessoes?: SessaoCaixaOperacional[] };
        if (!Array.isArray(dados.sessoes)) return;
        setLancamentos((atuais) =>
          reconciliarMovimentosDoCaixa(atuais, dados.sessoes!)
        );
      } catch (erro) {
        console.error("Não foi possível conciliar o caixa com o financeiro:", erro);
      }
    };

    conciliarCaixaLocal();
    window.addEventListener(EVENTO_CAIXA_ATUALIZADO, conciliarCaixaLocal);
    return () =>
      window.removeEventListener(EVENTO_CAIXA_ATUALIZADO, conciliarCaixaLocal);
  }, [carregado, usuarioAtual]);

  /* =======================================================
     SALVAMENTO AUTOMÁTICO
  ======================================================= */

  useEffect(() => {
    const atualizarDadosRecebidos = (
      evento: Event
    ) => {
      const detalhe = (evento as CustomEvent<{
        chave?: string;
        valor?: unknown;
      }>).detail;

      if (
        detalhe?.chave ===
          CHAVE_LANCAMENTOS &&
        Array.isArray(detalhe.valor)
      ) {
        setLancamentos(
          (detalhe.valor as Lancamento[]).map((item) => ({
            ...item,
            unidade: normalizarUnidade(item.unidade || ""),
          }))
        );
      }
      if (
        detalhe?.chave === CHAVE_CAIXA &&
        detalhe.valor &&
        typeof detalhe.valor === "object"
      ) {
        const sessoes = (detalhe.valor as { sessoes?: SessaoCaixaOperacional[] }).sessoes;
        if (Array.isArray(sessoes)) {
          setLancamentos((atuais) =>
            reconciliarMovimentosDoCaixa(atuais, sessoes)
          );
        }
      }
      if (
        detalhe?.chave ===
          CHAVE_IMPORTACOES &&
        Array.isArray(detalhe.valor)
      ) {
        setImportacoes(
          detalhe.valor as ImportacaoSalva[]
        );
      }
    };

    window.addEventListener(
      EVENTO_SINCRONIZACAO_REMOTA,
      atualizarDadosRecebidos
    );
    return () =>
      window.removeEventListener(
      EVENTO_SINCRONIZACAO_REMOTA,
      atualizarDadosRecebidos
    );
  }, []);

  useEffect(() => {
    if (!carregado) {
      return;
    }

    localStorage.setItem(
      CHAVE_LANCAMENTOS,
      JSON.stringify(
        lancamentos
      )
    );
  }, [
    lancamentos,
    carregado,
  ]);

  useEffect(() => {
    if (!carregado) {
      return;
    }

    localStorage.setItem(
      CHAVE_IMPORTACOES,
      JSON.stringify(
        importacoes
      )
    );
  }, [
    importacoes,
    carregado,
  ]);

  useEffect(() => {
    const avisarFalhaSincronizacao = () => {
      alert(
        "A gravação online não foi confirmada. Os dados continuam nesta tela e o sistema tentará sincronizar novamente automaticamente. Não atualize a página até a confirmação."
      );
    };
    window.addEventListener(
      "financeiro-sincronizacao-erro",
      avisarFalhaSincronizacao
    );
    return () =>
      window.removeEventListener(
        "financeiro-sincronizacao-erro",
        avisarFalhaSincronizacao
      );
  }, []);

  /* =======================================================
     UTILIDADES
  ======================================================= */

  const moeda = (
    valor: number
  ) =>
    valor.toLocaleString(
      "pt-BR",
      {
        style: "currency",

        currency: "BRL",
      }
    );

  const converterNumero = (
    valor: unknown
  ): number => {
    if (
      typeof valor ===
      "number"
    ) {
      return valor;
    }

    if (
      valor === null ||
      valor === undefined ||
      valor === ""
    ) {
      return 0;
    }

    let texto = String(
      valor
    )
      .trim()
      .replace("R$", "")
      .replace(/\s/g, "");

    if (
      texto.includes(",")
    ) {
      texto = texto
        .replace(/\./g, "")
        .replace(",", ".");
    }

    const numero =
      Number(texto);

    return Number.isFinite(
      numero
    )
      ? numero
      : 0;
  };

  /* =======================================================
     TOTAIS
  ======================================================= */

  const lancamentosFinanceiros =
    useMemo(
      () => lancamentos.filter(
        (item) =>
          !item.estornadoEm &&
          !item.estornoDeId &&
          item.classificacaoFinanceira !== "pessoal"
      ),
      [lancamentos]
    );

  const competenciasDashboard =
    useMemo(() => {
      const valores = Array.from(
        new Set(
          [
            ...lancamentosFinanceiros.map((item) => item.competencia.trim()),
            ...despesasPessoais.map((item) => item.competencia.trim()),
            ...investimentos.map((item) => item.competencia.trim()),
          ].filter(Boolean)
        )
      );

      return valores.sort(
        (a, b) => {
          const [mesA, anoA] =
            a.split("/");
          const [mesB, anoB] =
            b.split("/");

          return (
            Number(anoB) * 100 +
            Number(mesB) -
            (Number(anoA) * 100 +
              Number(mesA))
          );
        }
      );
    }, [lancamentos, despesasPessoais, investimentos]);

  const lancamentosDashboard =
    useMemo(
      () =>
        competenciaDashboard ===
        "Todas"
          ? lancamentosFinanceiros
          : lancamentosFinanceiros.filter(
              (item) =>
                item.competencia ===
                competenciaDashboard
            ),
      [
        lancamentos,
        competenciaDashboard,
      ]
    );

  const entradasDashboard =
    lancamentosDashboard.reduce(
      (total, item) =>
        total + item.entrada,
      0
    );

  const saidasDashboard =
    lancamentosDashboard.reduce(
      (total, item) =>
        total + item.saida,
      0
    );

  const saldoDashboard =
    entradasDashboard -
    saidasDashboard;

  const despesasPessoaisDashboard =
    despesasPessoais
      .filter(
        (item) =>
          Number(item.valorPago) > 0 &&
          (competenciaDashboard ===
            "Todas" ||
            item.competencia ===
              competenciaDashboard)
      )
      .reduce(
        (total, item) =>
          total +
          Number(item.valorPago),
        0
      );

  const investimentosDashboard = investimentos.filter(
    (item) =>
      competenciaDashboard === "Todas" ||
      item.competencia === competenciaDashboard
  );
  const aportesInvestimentosDashboard = investimentosDashboard
    .filter((item) => item.operacao === "Aporte")
    .reduce((total, item) => total + item.valor, 0);
  const resgatesInvestimentosDashboard = investimentosDashboard
    .filter((item) => item.operacao === "Resgate")
    .reduce((total, item) => total + item.valor, 0);
  const rendimentosInvestimentosDashboard = investimentosDashboard
    .filter((item) => item.operacao === "Rendimento")
    .reduce((total, item) => total + item.valor, 0);
  const patrimonioInvestidoDashboard =
    aportesInvestimentosDashboard +
    rendimentosInvestimentosDashboard -
    resgatesInvestimentosDashboard;
  const investimentosLiquidosDashboard =
    aportesInvestimentosDashboard -
    resgatesInvestimentosDashboard;

  const saldoRealDashboard =
    saldoDashboard -
    despesasPessoaisDashboard -
    aportesInvestimentosDashboard +
    resgatesInvestimentosDashboard;

  const resumoUnidadesDashboard =
    useMemo(() => {
      const totais = new Map<string, { entradas: number; saidas: number }>();
      lancamentosDashboard.forEach((item) => {
        const unidade = item.unidade?.trim() || "Sem unidade";
        const atual = totais.get(unidade) ?? { entradas: 0, saidas: 0 };
        atual.entradas += item.entrada;
        atual.saidas += item.saida;
        totais.set(unidade, atual);
      });
      return Array.from(totais.entries())
        .map(([unidade, valores]) => ({
          unidade,
          ...valores,
          saldo: valores.entradas - valores.saidas,
        }))
        .sort((a, b) => a.unidade.localeCompare(b.unidade, "pt-BR"));
    }, [lancamentosDashboard]);

  const totalResumoUnidadesDashboard = useMemo(
    () =>
      resumoUnidadesDashboard.reduce(
        (total, item) => ({
          entradas: total.entradas + item.entradas,
          saidas: total.saidas + item.saidas,
          saldo: total.saldo + item.saldo,
        }),
        { entradas: 0, saidas: 0, saldo: 0 }
      ),
    [resumoUnidadesDashboard]
  );

  const fluxoDashboard =
    useMemo<PontoFluxo[]>(() => {
      const pontos = new Map<
        string,
        PontoFluxo
      >();

      lancamentosDashboard.forEach(
        (item) => {
          const chave =
            competenciaDashboard ===
            "Todas"
              ? item.competencia ||
                "Sem período"
              : item.data ||
                item.dia;

          const rotulo =
            competenciaDashboard ===
            "Todas"
              ? chave
              : item.data
                ? item.data
                    .split("-")
                    .reverse()
                    .slice(0, 2)
                    .join("/")
                : item.dia;

          const atual =
            pontos.get(chave) ?? {
              chave,
              rotulo,
              entradas: 0,
              saidas: 0,
            };

          atual.entradas +=
            item.entrada;
          atual.saidas +=
            item.saida;

          pontos.set(chave, atual);
        }
      );

      return Array.from(
        pontos.values()
      ).sort((a, b) => {
        if (
          competenciaDashboard ===
          "Todas"
        ) {
          const [mesA, anoA] =
            a.chave.split("/");
          const [mesB, anoB] =
            b.chave.split("/");

          return (
            Number(anoA) * 100 +
            Number(mesA) -
            (Number(anoB) * 100 +
              Number(mesB))
          );
        }

        return a.chave.localeCompare(
          b.chave
        );
      });
    }, [
      lancamentosDashboard,
      competenciaDashboard,
    ]);

  const previewEntradas =
    preVisualizacao.reduce(
      (total, item) =>
        total +
        item.entrada,
      0
    );

  const previewSaidas =
    preVisualizacao.reduce(
      (total, item) =>
        total +
        item.saida,
      0
    );

  const previewSaldo =
    previewEntradas -
    previewSaidas;

  /* =======================================================
     BANCOS
  ======================================================= */

  const competenciasBancos =
    useMemo(() => {
      const lista = Array.from(
        new Set([
          ...lancamentosFinanceiros.map((item) => item.competencia.trim()),
          ...despesasPessoais.map((item) => item.competencia.trim()),
          ...investimentos.map((item) => item.competencia.trim()),
        ].filter(Boolean))
      );
      return lista.sort((a, b) => {
        const [mesA, anoA] = a.split("/");
        const [mesB, anoB] = b.split("/");
        return Number(anoB) * 100 + Number(mesB) - (Number(anoA) * 100 + Number(mesA));
      });
    }, [lancamentos, despesasPessoais, investimentos]);

  const unidadesDisponiveisBancos =
    useMemo(
      () =>
        Array.from(
          new Set([
            ...configuracoes.unidades.map(normalizarUnidade),
            ...lancamentosFinanceiros.map((item) => normalizarUnidade(item.unidade || "")),
          ].filter(Boolean))
        ).sort((a, b) => a.localeCompare(b, "pt-BR")),
      [configuracoes.unidades, lancamentos]
    );

  const lancamentosBancos =
    useMemo(
      () =>
        lancamentosFinanceiros.filter((item) => {
          const correspondeCompetencia =
            competenciaBancos === "Todas" ||
            item.competencia === competenciaBancos;
          const correspondeUnidade =
            unidadeBancos === "Todas" ||
            normalizarUnidade(item.unidade || "") === normalizarUnidade(unidadeBancos);
          const correspondeInicio =
            !dataInicialBancos ||
            Boolean(item.data && item.data >= dataInicialBancos);
          const correspondeFim =
            !dataFinalBancos ||
            Boolean(item.data && item.data <= dataFinalBancos);
          return (
            correspondeCompetencia &&
            correspondeUnidade &&
            correspondeInicio &&
            correspondeFim
          );
        }),
      [
        lancamentos,
        competenciaBancos,
        unidadeBancos,
        dataInicialBancos,
        dataFinalBancos,
      ]
    );

  const despesasPessoaisBancos =
    useMemo(
      () =>
        despesasPessoais.filter((item) => {
          const correspondeCompetencia =
            competenciaBancos === "Todas" || item.competencia === competenciaBancos;
          const correspondeInicio =
            !dataInicialBancos || Boolean(item.vencimento && item.vencimento >= dataInicialBancos);
          const correspondeFim =
            !dataFinalBancos || Boolean(item.vencimento && item.vencimento <= dataFinalBancos);
          return (
            item.status !== "Dispensado" &&
            Number(item.valorPago) > 0 &&
            Boolean(item.formaPagamento?.trim()) &&
            correspondeCompetencia &&
            correspondeInicio &&
            correspondeFim
          );
        }),
      [despesasPessoais, competenciaBancos, dataInicialBancos, dataFinalBancos]
    );
  const investimentosBancos = useMemo(
    () =>
      investimentos.filter((item) => {
        const correspondeCompetencia =
          competenciaBancos === "Todas" || item.competencia === competenciaBancos;
        const correspondeInicio = !dataInicialBancos || item.data >= dataInicialBancos;
        const correspondeFim = !dataFinalBancos || item.data <= dataFinalBancos;
        return correspondeCompetencia && correspondeInicio && correspondeFim;
      }),
    [investimentos, competenciaBancos, dataInicialBancos, dataFinalBancos]
  );

  const resumoBancos =
    useMemo<ResumoBanco[]>(() => {
      const mapa = new Map<string, ResumoBanco>();

      lancamentosBancos.forEach((lancamento) => {
        const grupo = agruparBancoOuCartao(lancamento.formaPagamento);
        const atual = mapa.get(grupo.chave) ?? {
          chave: grupo.chave,
          nome: grupo.nome,
          entradas: 0,
          entradasPix: 0,
          entradasCartao: 0,
          saidas: 0,
          saidasPessoais: 0,
          investimentos: 0,
          aportesInvestimentos: 0,
          resgatesInvestimentos: 0,
          saldo: 0,
          quantidade: 0,
        };

        atual.entradas += lancamento.entrada;
        if (grupo.modalidade === "Pix") {
          atual.entradasPix += lancamento.entrada;
        } else if (grupo.modalidade === "Cartão") {
          atual.entradasCartao += lancamento.entrada;
        }
        atual.saidas += lancamento.saida;
        atual.quantidade += 1;
        atual.saldo = atual.entradas - atual.saidas - atual.saidasPessoais;
        mapa.set(grupo.chave, atual);
      });


      despesasPessoaisBancos.forEach((despesa) => {
        const grupo = agruparBancoOuCartao(despesa.formaPagamento || "");
        const atual = mapa.get(grupo.chave) ?? {
          chave: grupo.chave,
          nome: grupo.nome,
          entradas: 0,
          entradasPix: 0,
          entradasCartao: 0,
          saidas: 0,
          saidasPessoais: 0,
          investimentos: 0,
          aportesInvestimentos: 0,
          resgatesInvestimentos: 0,
          saldo: 0,
          quantidade: 0,
        };
        atual.saidasPessoais += Number(despesa.valorPago);
        atual.quantidade += 1;
        atual.saldo = atual.entradas - atual.saidas - atual.saidasPessoais;
        mapa.set(grupo.chave, atual);
      });
      investimentosBancos.forEach((investimento) => {
        const grupo = agruparBancoOuCartao(investimento.banco);
        const atual = mapa.get(grupo.chave) ?? {
          chave: grupo.chave,
          nome: grupo.nome,
          entradas: 0,
          entradasPix: 0,
          entradasCartao: 0,
          saidas: 0,
          saidasPessoais: 0,
          investimentos: 0,
          aportesInvestimentos: 0,
          resgatesInvestimentos: 0,
          saldo: 0,
          quantidade: 0,
        };
        if (investimento.operacao === "Aporte") {
          atual.aportesInvestimentos += investimento.valor;
          atual.investimentos += investimento.valor;
        } else if (investimento.operacao === "Resgate") {
          atual.resgatesInvestimentos += investimento.valor;
          atual.investimentos -= investimento.valor;
        } else {
          atual.investimentos += investimento.valor;
        }
        atual.quantidade += 1;
        atual.saldo =
          atual.entradas -
          atual.saidas -
          atual.saidasPessoais -
          atual.aportesInvestimentos +
          atual.resgatesInvestimentos;
        mapa.set(grupo.chave, atual);
      });
      return Array.from(mapa.values()).sort(
        (a, b) =>
          b.entradas + b.saidas + b.saidasPessoais + Math.abs(b.investimentos) -
          (a.entradas + a.saidas + a.saidasPessoais + Math.abs(a.investimentos))
      );
    }, [lancamentosBancos, despesasPessoaisBancos, investimentosBancos]);

  const movimentacoesBanco =
    useMemo(() => {
      if (!bancoSelecionado) return [];
      return lancamentosBancos.filter(
        (item) => agruparBancoOuCartao(item.formaPagamento).chave === bancoSelecionado
      );
    }, [lancamentosBancos, bancoSelecionado]);

  const nomeBancoSelecionado =
    resumoBancos.find((item) => item.chave === bancoSelecionado)?.nome ?? "";

  const limparFiltrosBancos = () => {
    setCompetenciaBancos("Todas");
    setDataInicialBancos("");
    setDataFinalBancos("");
    setUnidadeBancos("Todas");
    setBancoSelecionado(null);
  };

  /* =======================================================
     IMPORTAÇÃO EXCEL
  ======================================================= */

  const importarExcel = (
    arquivo: File
  ) => {
    setArquivoNome(
      arquivo.name
    );

    setMensagem(
      "Lendo a planilha..."
    );

    setPreVisualizacao([]);

    const periodoArquivo =
      detectarMesAnoArquivo(
        arquivo.name
      );

    if (
      !periodoArquivo.mes ||
      !periodoArquivo.ano
    ) {
      setMensagem(
        "Não consegui identificar o mês e o ano pelo nome do arquivo. Use um nome como JULHO 2026.xlsx."
      );

      return;
    }

    const leitor =
      new FileReader();

    leitor.onload = (
      evento
    ) => {
      try {
        const conteudo =
          evento.target
            ?.result;

        if (!conteudo) {
          setMensagem(
            "Não foi possível abrir o arquivo."
          );

          return;
        }

        const workbook =
          XLSX.read(
            conteudo,
            {
              type: "array",

              cellDates: true,
            }
          );

        const novosLancamentos: Lancamento[] =
          [];

        const abasDias =
          workbook.SheetNames.filter(
            (nome) =>
              /^(0[1-9]|[12][0-9]|3[01])$/.test(
                nome
              )
          );

        abasDias.forEach(
          (nomeAba) => {
            const planilha =
              workbook.Sheets[
                nomeAba
              ];

            if (!planilha) {
              return;
            }

            const linhas =
              XLSX.utils.sheet_to_json<
                unknown[]
              >(planilha, {
                header: 1,

                defval: "",

                raw: true,

                range: "A2:H41",
              });

            linhas.forEach(
              (
                linha,
                indice
              ) => {
                const descricao =
                  String(
                    linha[0] ??
                      ""
                  ).trim();

                const tipoEntrada =
                  String(
                    linha[2] ??
                      ""
                  ).trim();

                const tipoSaida =
                  String(
                    linha[3] ??
                      ""
                  ).trim();

                const formaPagamento =
                  String(
                    linha[4] ??
                      ""
                  ).trim();

                const entrada =
                  converterNumero(
                    linha[5]
                  );

                const saida =
                  converterNumero(
                    linha[6]
                  );

                const unidade =
                  String(
                    linha[7] ??
                      ""
                  ).trim();

                if (
                  descricao ===
                    "" ||
                  (entrada === 0 &&
                    saida === 0)
                ) {
                  return;
                }

                const dataCompleta =
                  `${periodoArquivo.ano}-${periodoArquivo.mes}-${nomeAba}`;

                novosLancamentos.push(
                  {
                    id: `excel-${arquivo.name.trim().toLowerCase()}-${nomeAba}-${indice}`,

                    dia:
                      nomeAba,

                    data:
                      dataCompleta,

                    competencia:
                      `${periodoArquivo.mes}/${periodoArquivo.ano}`,

                    descricao,

                    tipoEntrada,

                    tipoSaida,

                    formaPagamento,

                    entrada,

                    saida,

                    unidade,

                    origem:
                      "excel",
                  }
                );
              }
            );
          }
        );

        if (
          novosLancamentos.length ===
          0
        ) {
          setMensagem(
            "Nenhum lançamento foi encontrado."
          );

          return;
        }

        const lancamentosAusentes =
          filtrarSomenteLancamentosAusentes(
            lancamentos,
            novosLancamentos
          );

        const quantidadeJaRegistrada =
          novosLancamentos.length -
          lancamentosAusentes.length;

        setPreVisualizacao(
          lancamentosAusentes
        );

        if (
          lancamentosAusentes.length ===
          0
        ) {
          setMensagem(
            `Conferência concluída: os ${novosLancamentos.length} lançamentos de ${periodoArquivo.mes}/${periodoArquivo.ano} já estão registrados. Nenhum lançamento foi duplicado.`
          );

          return;
        }

        setMensagem(
          `Conferência concluída para ${periodoArquivo.mes}/${periodoArquivo.ano}: ${novosLancamentos.length} linha(s) lida(s), ${quantidadeJaRegistrada} já registrada(s) e ${lancamentosAusentes.length} ausente(s). Confira apenas os itens ausentes e confirme a importação.`
        );
      } catch (erro) {
        console.error(
          "Erro ao importar:",
          erro
        );

        setMensagem(
          "Erro ao ler a planilha. Nenhum dado foi salvo."
        );
      }
    };

    leitor.onerror = () => {
      setMensagem(
        "Não foi possível abrir o arquivo selecionado."
      );
    };

    leitor.readAsArrayBuffer(
      arquivo
    );
  };

  const confirmarImportacao =
    async () => {
      if (
        preVisualizacao.length ===
          0 ||
        !arquivoNome
      ) {
        return;
      }

      setMensagem(
        "Conferindo novamente com o banco antes de salvar..."
      );

      let lancamentosConfirmados =
        lancamentos;

      if (
        supabaseConfigurado
      ) {
        try {
          lancamentosConfirmados =
            (await carregarLancamentosEstruturados()) as Lancamento[];
        } catch (erro) {
          console.error(
            "Erro ao conferir importação no banco:",
            erro
          );
          setMensagem(
            "Não foi possível conferir os dados diretamente no banco. Nenhum lançamento foi incluído. Aguarde alguns segundos e tente novamente."
          );
          return;
        }
      }

      const itensAindaAusentes =
        filtrarSomenteLancamentosAusentes(
          lancamentosConfirmados,
          preVisualizacao
        );

      setLancamentos([
        ...lancamentosConfirmados,
        ...itensAindaAusentes,
      ]);

      if (
        itensAindaAusentes.length >
        0
      ) {
        setImportacoes(
          (dadosAtuais) => {
            const registroAtualizado = {
              nomeArquivo:
                arquivoNome,

              dataImportacao:
                new Date().toLocaleString(
                  "pt-BR"
                ),
            };

            const indiceExistente =
              dadosAtuais.findIndex(
                (item) =>
                  item.nomeArquivo
                    .trim()
                    .toLocaleLowerCase(
                      "pt-BR"
                    ) ===
                  arquivoNome
                    .trim()
                    .toLocaleLowerCase(
                      "pt-BR"
                    )
              );

            if (
              indiceExistente === -1
            ) {
              return [
                ...dadosAtuais,
                registroAtualizado,
              ];
            }

            return dadosAtuais.map(
              (item, indice) =>
                indice ===
                indiceExistente
                  ? registroAtualizado
                  : item
            );
          }
        );
      }

      setMensagem(
        itensAindaAusentes.length === 0
          ? "Conferência final concluída: todos esses lançamentos já estavam no banco. Nenhuma cópia foi criada."
          : `${itensAindaAusentes.length} lançamento(s) realmente ausente(s) incluído(s) com sucesso. Os demais foram ignorados para evitar duplicação.`
      );

      setPreVisualizacao(
        []
      );

      setArquivoNome("");
    };

  const cancelarImportacao =
    () => {
      setPreVisualizacao(
        []
      );

      setArquivoNome("");

      setMensagem("");
    };

  /* =======================================================
     RECEITAS E DESPESAS
  ======================================================= */

  const salvarLancamentoManual =
    (
      tipo:
        | "Entrada"
        | "Saída"
    ) => {
      if (!usuarioAtual) return;
      const descricao =
        formulario.descricao.trim();

      const valor =
        converterNumero(
          formulario.valor
        );

      if (
        !formulario.data
      ) {
        alert(
          "Informe a data."
        );

        return;
      }

      if (!descricao) {
        alert(
          "Digite uma descrição."
        );

        return;
      }

      if (valor <= 0) {
        alert(
          "Digite um valor maior que zero."
        );

        return;
      }

      if (
        !formulario.formaPagamento
      ) {
        alert(
          "Selecione um banco ou conta."
        );

        return;
      }

      if (
        !formulario.unidade
      ) {
        alert(
          "Selecione uma unidade."
        );

        return;
      }

      if (
        tipo === "Entrada" &&
        !formulario.tipoEntrada
      ) {
        alert(
          "Selecione o tipo de entrada."
        );

        return;
      }

      if (
        tipo === "Saída" &&
        !formulario.tipoSaida
      ) {
        alert(
          "Selecione o tipo de saída."
        );

        return;
      }

      if (
        tipo === "Saída" &&
        lancamentoEditando &&
        classificacaoEdicao === "pessoal"
      ) {
        const original = lancamentos.find((item) => item.id === lancamentoEditando);
        if (!original) {
          alert("O lançamento selecionado não foi encontrado.");
          return;
        }
        reclassificarSaidaComoPessoal({
          ...original,
          data: formulario.data,
          dia: diaDaData(formulario.data),
          competencia: competenciaDaData(formulario.data),
          descricao,
          saida: valor,
          tipoSaida: formulario.tipoSaida,
          formaPagamento: formulario.formaPagamento,
          unidade: formulario.unidade,
        });
        setFormulario(criarFormularioVazio());
        setLancamentoEditando(null);
        setClassificacaoEdicao("empresarial");
        return;
      }

      if (lancamentoEditando) {
        const original = lancamentos.find((item) => item.id === lancamentoEditando);
        if (!original) {
          alert("O lançamento selecionado não foi encontrado.");
          return;
        }

        const podeEditarTodosOsCampos = usuarioAtual.perfil === "Administrador";
        const valorOriginal = original.entrada > 0 ? original.entrada : original.saida;
        const historico = {
          dataHora: new Date().toISOString(),
          usuarioId: usuarioAtual.id,
          usuarioNome: usuarioAtual.nome,
          dadosAnteriores: {
            data: original.data,
            descricao: original.descricao,
            valor: valorOriginal,
            tipoEntrada: original.tipoEntrada,
            tipoSaida: original.tipoSaida,
            formaPagamento: original.formaPagamento,
            unidade: original.unidade,
          },
        };

        const atualizado: Lancamento = {
          ...original,
          ...(podeEditarTodosOsCampos
            ? {
                data: formulario.data,
                dia: diaDaData(formulario.data),
                competencia: competenciaDaData(formulario.data),
                descricao,
                tipoEntrada: tipo === "Entrada" ? formulario.tipoEntrada : "",
                tipoSaida: tipo === "Saída" ? formulario.tipoSaida : "",
                formaPagamento: formulario.formaPagamento,
                entrada: tipo === "Entrada" ? valor : 0,
                saida: tipo === "Saída" ? valor : 0,
              }
            : {}),
          unidade: formulario.unidade,
          historicoEdicoes: [...(original.historicoEdicoes ?? []), historico],
        };

        setLancamentos((dadosAtuais) =>
          dadosAtuais.map((item) => {
            if (item.id === original.id) return atualizado;
            if (item.id === "taxa-cartao-" + original.id) {
              return { ...item, unidade: formulario.unidade };
            }
            return item;
          })
        );
        setFormulario(criarFormularioVazio());
        setLancamentoEditando(null);
        setClassificacaoEdicao("empresarial");
        alert(
          podeEditarTodosOsCampos
            ? "Lançamento atualizado sem criar nova movimentação no caixa."
            : "Unidade atualizada sem criar nova receita ou movimentação no caixa."
        );
        return;
      }

      if (!usuarioPodeMovimentar(usuarioAtual)) {
        if (window.confirm(`${mensagemCaixaFechado}\n\nDeseja abrir o caixa agora?`)) setPagina("Secretaria e Caixa");
        return;
      }

      const cartao = calcularTaxaCartao(
        valor,
        formulario.formaPagamento,
        formulario.parcelasCartao
      );

      const identificacaoCaixa = registrarMovimentoCaixa(usuarioAtual, {
        natureza: tipo === "Entrada" ? "entrada" : "saida",
        origem: tipo === "Entrada" ? "receita" : "despesa",
        origemId: lancamentoEditando ?? `manual-${Date.now()}`,
        descricao,
        tipoEntrada: tipo === "Entrada" ? formulario.tipoEntrada : "",
        tipoSaida: tipo === "Saída" ? formulario.tipoSaida : "",
        valor,
        formaPagamento: formulario.formaPagamento,
        unidade: formulario.unidade,
        modalidadeCartao: cartao.modalidade ?? undefined,
        parcelasCartao: cartao.parcelas,
        taxaCartao: cartao.taxa,
        valorLiquido: cartao.liquido,
      });

      const novoLancamento: Lancamento =
        {
          id:
            lancamentoEditando ??
            `manual-${Date.now()}-${Math.random()}`,

          dia:
            diaDaData(
              formulario.data
            ),

          data:
            formulario.data,

          competencia:
            competenciaDaData(
              formulario.data
            ),

          descricao,

          tipoEntrada:
            tipo ===
            "Entrada"
              ? formulario.tipoEntrada
              : "",

          tipoSaida:
            tipo ===
            "Saída"
              ? formulario.tipoSaida
              : "",

          formaPagamento:
            formulario.formaPagamento,

          entrada:
            tipo ===
            "Entrada"
              ? valor
              : 0,

          saida:
            tipo ===
            "Saída"
              ? valor
              : 0,

          unidade:
            formulario.unidade,

          origem:
            "manual",
          usuarioResponsavelId: usuarioAtual.id,
          usuarioResponsavelNome: usuarioAtual.nome,
          caixaId: "caixaId" in identificacaoCaixa ? identificacaoCaixa.caixaId : undefined,
          movimentoCaixaId: identificacaoCaixa.id,
          operacaoAdministrativa: usuarioAtual.perfil === "Administrador",
          parcelasCartao: cartao.parcelas,
          taxaCartao: cartao.taxa,
          valorLiquidoCartao: cartao.liquido,
        };

      if (
        lancamentoEditando
      ) {
        setLancamentos(
          (dadosAtuais) =>
            dadosAtuais.map(
              (item) =>
                item.id ===
                lancamentoEditando
                  ? novoLancamento
                  : item
            )
        );
      } else {
        setLancamentos((dadosAtuais) =>
          mesclarLancamentosSemDuplicarMovimento(
            dadosAtuais,
            [novoLancamento]
          )
        );
      }


      if (tipo === "Entrada") {
        const taxaId = "taxa-cartao-" + novoLancamento.id;
        setLancamentos((atuais) => {
          const semTaxaAnterior = atuais.filter((item) => item.id !== taxaId);
          if (cartao.taxa <= 0) return semTaxaAnterior;
          const despesaTaxa: Lancamento = {
            id: taxaId,
            dia: novoLancamento.dia,
            data: novoLancamento.data,
            competencia: novoLancamento.competencia,
            descricao: "Taxa de cartão - " + descricao,
            tipoEntrada: "",
            tipoSaida: "Taxas de cartão",
            formaPagamento: formulario.formaPagamento,
            entrada: 0,
            saida: cartao.taxa,
            unidade: formulario.unidade,
            origem: "manual",
            usuarioResponsavelId: usuarioAtual.id,
            usuarioResponsavelNome: usuarioAtual.nome,
            caixaId: "caixaId" in identificacaoCaixa ? identificacaoCaixa.caixaId : undefined,
            operacaoAdministrativa: usuarioAtual.perfil === "Administrador",
            parcelasCartao: cartao.parcelas,
          };
          return [...semTaxaAnterior, despesaTaxa];
        });

        if (cartao.taxa > 0) {
          registrarMovimentoCaixa(usuarioAtual, {
            natureza: "saida",
            origem: "taxa_cartao",
            origemId: taxaId,
            descricao: "Taxa de cartão - " + descricao,
            tipoSaida: "Taxas de cartão",
            valor: cartao.taxa,
            formaPagamento: formulario.formaPagamento,
            unidade: formulario.unidade,
            modalidadeCartao: cartao.modalidade ?? undefined,
            parcelasCartao: cartao.parcelas,
          });
        }
      }
      const estavaEditando =
        Boolean(
          lancamentoEditando
        );

      setFormulario(
        criarFormularioVazio()
      );

      setLancamentoEditando(
        null
      );
      setClassificacaoEdicao("empresarial");

      alert(
        estavaEditando
          ? "Lançamento atualizado com sucesso."
          : "Lançamento salvo com sucesso."
      );
    };

  const editarLancamento =
    (
      lancamento: Lancamento
    ) => {
      setLancamentoEditando(
        lancamento.id
      );
      setClassificacaoEdicao(
        lancamento.classificacaoFinanceira === "pessoal"
          ? "pessoal"
          : "empresarial"
      );

      setFormulario({
        data:
          lancamento.data ||
          hojeISO(),

        descricao:
          lancamento.descricao,

        valor: String(
          lancamento.entrada >
            0
            ? lancamento.entrada
            : lancamento.saida
        ).replace(
          ".",
          ","
        ),

        tipoEntrada:
          lancamento.tipoEntrada,

        tipoSaida:
          lancamento.tipoSaida,

        formaPagamento:
          lancamento.formaPagamento,

        parcelasCartao:
          lancamento.parcelasCartao ?? 2,

        unidade:
          lancamento.unidade ||
          "CEDEP",
      });

      setPagina(
        lancamento.entrada >
          0
          ? "Receitas"
          : "Despesas"
      );

      window.scrollTo({
        top: 0,

        behavior: "smooth",
      });
    };

  const reclassificarSaidaComoPessoal = (lancamento: Lancamento) => {
    if (!usuarioAtual || usuarioAtual.perfil !== "Administrador") {
      alert("Somente o Administrador pode reclassificar uma saída como despesa pessoal.");
      return;
    }
    if (lancamento.saida <= 0 || lancamento.estornoDeId || lancamento.estornadoEm) {
      alert("Somente saídas ativas podem ser reclassificadas.");
      return;
    }

    const categoria = window.prompt(
      "Informe a categoria da despesa pessoal:",
      lancamento.tipoSaida || "Outros"
    );
    if (!categoria?.trim()) return;

    const motivo = window.prompt(
      "Informe o motivo obrigatório da reclassificação:",
      "Saída registrada pela Secretaria que pertence às despesas pessoais."
    );
    if (!motivo?.trim()) return;

    if (!window.confirm(
      "Esta saída deixará de compor as despesas da escola e passará para Despesas Pessoais. O movimento do caixa será preservado. Deseja continuar?"
    )) return;

    const identificadorOrigem = lancamento.movimentoCaixaId || lancamento.id;
    const idPessoal = `pessoal-caixa-${identificadorOrigem}`;
    const registroPessoal: DespesaPessoal = {
      id: idPessoal,
      competencia: lancamento.competencia || competenciaDaData(lancamento.data),
      descricao: lancamento.descricao,
      valorPrevisto: lancamento.saida,
      valorPago: lancamento.saida,
      status: "Pago",
      vencimento: lancamento.data,
      categoria: categoria.trim(),
      formaPagamento: lancamento.formaPagamento,
      observacao: [
        motivo.trim(),
        `Reclassificada do caixa ${lancamento.caixaId || "registrado"} sem alterar sua movimentação.`,
      ].join(" | "),
      origem: "caixa",
      movimentoCaixaId: lancamento.movimentoCaixaId,
      caixaId: lancamento.caixaId,
      reclassificadoPorId: usuarioAtual.id,
      reclassificadoPorNome: usuarioAtual.nome,
      reclassificadoEm: new Date().toISOString(),
    };

    const pessoaisAtuais = carregarDespesasPessoais();
    const jaExiste = pessoaisAtuais.some((item) => item.id === idPessoal);
    const pessoaisAtualizadas = jaExiste
      ? pessoaisAtuais.map((item) => item.id === idPessoal ? registroPessoal : item)
      : [...pessoaisAtuais, registroPessoal];

    localStorage.setItem(
      "financeiro-cedep-despesas-pessoais",
      JSON.stringify(pessoaisAtualizadas)
    );
    setDespesasPessoais(pessoaisAtualizadas);
    setLancamentos((atuais) => {
      const reclassificado: Lancamento = {
        ...lancamento,
        classificacaoFinanceira: "pessoal",
        reclassificadoPorId: usuarioAtual.id,
        reclassificadoPorNome: usuarioAtual.nome,
        reclassificadoEm: new Date().toISOString(),
        motivoReclassificacao: motivo.trim(),
      };
      return atuais.some((item) => item.id === lancamento.id)
        ? atuais.map((item) => item.id === lancamento.id ? reclassificado : item)
        : [...atuais, reclassificado];
    });
    window.dispatchEvent(new Event("financeiro-despesas-pessoais-atualizadas"));
    alert("Saída transferida para Despesas Pessoais. O caixa original não foi alterado.");
  };

  const excluirLancamento =
    (
      lancamento: Lancamento
    ) => {
      if (
        lancamento.contaId ||
        lancamento.caixaId ||
        lancamento.movimentoCaixaId
      ) {
        alert(
          "Este lançamento está vinculado a uma conta ou movimentação de caixa. Use Estornar para preservar o histórico e manter os módulos sincronizados."
        );
        return;
      }

      const confirmar =
        window.confirm(
          `Deseja realmente excluir "${lancamento.descricao}"?`
        );

      if (!confirmar) {
        return;
      }

      setLancamentos(
        (dadosAtuais) =>
          dadosAtuais.filter(
            (item) =>
              item.id !==
              lancamento.id
          )
      );
    };


  const estornarLancamento = (lancamento: Lancamento) => {
    if (lancamento.estornoDeId || lancamento.estornadoEm) {
      alert("Este lançamento já é um estorno ou já foi estornado.");
      return;
    }
    if (!usuarioAtual) return;
    if (!usuarioPodeMovimentar(usuarioAtual)) {
      if (window.confirm(mensagemCaixaFechado + "\n\nDeseja abrir o caixa agora?")) {
        setPagina("Secretaria e Caixa");
      }
      return;
    }
    const motivo = window.prompt("Informe o motivo obrigatório do estorno:");
    if (!motivo?.trim()) return;

    const agora = new Date().toISOString();
    const estorno: Lancamento = {
      ...lancamento,
      id: "estorno-" + lancamento.id + "-" + Date.now(),
      descricao: "Estorno: " + lancamento.descricao,
      entrada: lancamento.saida,
      saida: lancamento.entrada,
      tipoEntrada: lancamento.saida > 0 ? "Estorno de saída" : "",
      tipoSaida: lancamento.entrada > 0 ? "Estorno de entrada" : "",
      estornoDeId: lancamento.id,
      motivoEstorno: motivo.trim(),
      usuarioResponsavelId: usuarioAtual.id,
      usuarioResponsavelNome: usuarioAtual.nome,
      operacaoAdministrativa: usuarioAtual.perfil === "Administrador",
    };

    const movimentoEstorno = registrarMovimentoCaixa(usuarioAtual, {
      natureza: lancamento.entrada > 0 ? "estorno_entrada" : "estorno_saida",
      origem: "lancamento",
      origemId: lancamento.id,
      descricao: estorno.descricao,
      tipoEntrada: lancamento.saida > 0 ? (lancamento.tipoSaida || "Despesa") : "",
      tipoSaida: lancamento.entrada > 0 ? (lancamento.tipoEntrada || "Receita") : "",
      valor: Math.max(lancamento.entrada, lancamento.saida),
      formaPagamento: lancamento.formaPagamento,
      unidade: lancamento.unidade,
      estornoDeId: lancamento.movimentoCaixaId,
      motivoEstorno: motivo.trim(),
    });
    estorno.caixaId = "caixaId" in movimentoEstorno ? movimentoEstorno.caixaId : undefined;
    estorno.movimentoCaixaId = movimentoEstorno.id;

    setLancamentos((atuais) => [
      ...atuais.map((item) => item.id === lancamento.id ? { ...item, estornadoEm: agora } : item),
      estorno,
    ]);
    alert(
      usuarioAtual.perfil === "Administrador"
        ? "Estorno administrativo registrado fora de sessão de caixa."
        : "Estorno registrado no financeiro e no caixa do usuário."
    );
  };

  const estornarMovimentoDaSecretaria = async (
    movimento: import("./servicos/caixaOperacional").MovimentoCaixa,
    motivo: string,
    estornoMovimentoId: string
  ) => {
    if (!usuarioAtual) return;
    const original = lancamentos.find((item) =>
      item.movimentoCaixaId === movimento.id ||
      item.id === `secretaria-${movimento.origemId}`
    );
    if (!original || original.estornadoEm || original.estornoDeId) return;

    if (original.contaId) {
      const contasBanco = await carregarContasEstruturadas();
      const contasAtuais = contasBanco ?? JSON.parse(localStorage.getItem(CHAVE_CONTAS) ?? "[]");
      const conta = contasAtuais.find((item: Conta) => item.id === original.contaId);
      if (!conta) {
        throw new Error("A conta vinculada a este recebimento não foi encontrada.");
      }

      const valorEstornado = Math.max(original.entrada, original.saida);
      const valorPago = Math.max(0, (conta.valorPago ?? 0) - valorEstornado);
      const contaAtualizada: Conta = {
        ...conta,
        valorPago,
        status: valorPago > 0 ? "Parcial" : "Pendente",
        dataBaixa: valorPago > 0 ? conta.dataBaixa : undefined,
        atualizadoPorId: usuarioAtual.id,
        atualizadoEm: new Date().toISOString(),
      };

      await registrarEstornoBaixaEstruturada({
        contaId: conta.id,
        usuarioId: usuarioAtual.id,
        motivo,
      });
      await salvarContaEstruturada(contaAtualizada, usuarioAtual.id);

      const contasAtualizadas = contasAtuais.map((item: Conta) =>
        item.id === contaAtualizada.id ? contaAtualizada : item
      );
      localStorage.setItem(CHAVE_CONTAS, JSON.stringify(contasAtualizadas));
      window.dispatchEvent(new Event("financeiro-contas-atualizadas"));
    }

    const agora = new Date().toISOString();
    const estorno: Lancamento = {
      ...original,
      id: `estorno-${original.id}-${Date.now()}`,
      descricao: `Estorno: ${original.descricao}`,
      entrada: original.saida,
      saida: original.entrada,
      tipoEntrada: original.saida > 0 ? "Estorno de saída" : "",
      tipoSaida: original.entrada > 0 ? "Estorno de entrada" : "",
      estornoDeId: original.id,
      motivoEstorno: motivo,
      usuarioResponsavelId: usuarioAtual.id,
      usuarioResponsavelNome: usuarioAtual.nome,
      caixaId: original.caixaId,
      movimentoCaixaId: estornoMovimentoId,
    };
    const taxaOriginal = lancamentos.find(
      (item) => item.id === `taxa-cartao-${movimento.origemId}` && !item.estornadoEm
    );
    const estornoTaxa: Lancamento | null = taxaOriginal
      ? {
          ...taxaOriginal,
          id: `estorno-${taxaOriginal.id}-${Date.now()}`,
          descricao: "Estorno: Taxa de cartão",
          entrada: taxaOriginal.saida,
          saida: 0,
          tipoEntrada: "Estorno de taxa de cartão",
          tipoSaida: "",
          estornoDeId: taxaOriginal.id,
          motivoEstorno: motivo,
          usuarioResponsavelId: usuarioAtual.id,
          usuarioResponsavelNome: usuarioAtual.nome,
          caixaId: original.caixaId,
          movimentoCaixaId: estornoMovimentoId,
        }
      : null;
    setLancamentos((atuais) => [
      ...atuais.map((item) =>
        item.id === original.id || item.id === taxaOriginal?.id
          ? { ...item, estornadoEm: agora }
          : item
      ),
      estorno,
      ...(estornoTaxa ? [estornoTaxa] : []),
    ]);
  };

  const excluirMovimentoDaSecretaria = (
    movimento: import("./servicos/caixaOperacional").MovimentoCaixa
  ) => {
    setLancamentos((atuais) => atuais.filter((item) =>
      item.movimentoCaixaId !== movimento.id &&
      item.id !== `secretaria-${movimento.origemId}` &&
      item.id !== `taxa-cartao-${movimento.origemId}`
    ));
  };

  const estornarContaFinanceira = (conta: Conta, valor: number, motivo: string) => {
    if (!usuarioAtual) return;
    const data = hojeISO();
    const prefixoBaixa = `baixa-${conta.id}-`;
    setLancamentos((atuais) => {
      const original = [...atuais].reverse().find((item) =>
        !item.estornadoEm &&
        !item.estornoDeId &&
        (item.contaId === conta.id || item.id.startsWith(prefixoBaixa))
      );
      const lancamento: Lancamento = {
      id: "estorno-conta-" + conta.id + "-" + Date.now(),
      dia: diaDaData(data),
      data,
      competencia: competenciaDaData(data),
      descricao: "Estorno: " + conta.descricao + " (" + motivo + ")",
      tipoEntrada: conta.tipo === "pagar" ? "Estorno de conta paga" : "",
      tipoSaida: conta.tipo === "receber" ? "Estorno de conta recebida" : "",
      formaPagamento: conta.formaPagamentoBaixa || conta.banco,
      entrada: conta.tipo === "pagar" ? valor : 0,
      saida: conta.tipo === "receber" ? valor : 0,
      unidade: conta.unidade,
      origem: "manual",
      estornoDeId: original?.id ?? conta.id,
      contaId: conta.id,
      motivoEstorno: motivo,
      usuarioResponsavelId: usuarioAtual.id,
      usuarioResponsavelNome: usuarioAtual.nome,
      operacaoAdministrativa: usuarioAtual.perfil === "Administrador",
      };
      return [
        ...atuais.map((item) =>
          item.id === original?.id
            ? { ...item, estornadoEm: new Date().toISOString() }
            : item
        ),
        lancamento,
      ];
    });
  };
  const cancelarEdicao =
    () => {
      setFormulario(
        criarFormularioVazio()
      );

      setLancamentoEditando(
        null
      );
      setClassificacaoEdicao("empresarial");
    };

  /* =======================================================
     BAIXA CONTAS A RECEBER / PAGAR
  ======================================================= */

  const baixarContaFinanceira =
    (
      conta: Conta
    ) => {
      const dataBaixa =
        conta.dataBaixa ||
        hojeISO();

      const contaRecorrente =
        conta.tipo === "pagar" &&
        conta.id.startsWith("recorrente-");
      const ocorrenciaRecorrenteId =
        contaRecorrente
          ? conta.id.slice("recorrente-".length)
          : "";
      const valorLancamento =
        contaRecorrente
          ? conta.valorPago ?? conta.valor
          : conta.valor;

      const novoLancamento: Lancamento =
        {
          id: contaRecorrente
            ? `recorrente-pagamento-${ocorrenciaRecorrenteId}`
            : `baixa-${conta.id}`,

          dia:
            diaDaData(
              dataBaixa
            ),

          data:
            dataBaixa,

          competencia:
            competenciaDaData(
              dataBaixa
            ),

          descricao:
            conta.descricao,

          tipoEntrada:
            conta.tipo ===
            "receber"
              ? conta.categoria ||
                "Conta Recebida"
              : "",

          tipoSaida:
            conta.tipo ===
            "pagar"
              ? conta.categoria ||
                "Conta Paga"
              : "",

          formaPagamento:
            conta.formaPagamentoBaixa || conta.banco,

          parcelasCartao:
            conta.parcelasCartao,

          taxaCartao:
            conta.taxaCartao,

          valorLiquidoCartao:
            conta.valorLiquidoCartao,

          entrada:
            conta.tipo ===
            "receber"
              ? valorLancamento
              : 0,

          saida:
            conta.tipo ===
            "pagar"
              ? valorLancamento
              : 0,

          unidade:
            conta.unidade,

          origem:
            "manual",
          contaId: conta.id,
        };

      const detalheProfessor = conta.detalhamentoProfessor;
      const baseProfessor = {
        dia: novoLancamento.dia,
        data: novoLancamento.data,
        competencia: novoLancamento.competencia,
        formaPagamento: novoLancamento.formaPagamento,
        entrada: 0,
        unidade: conta.unidade,
        origem: "manual" as const,
        contaId: conta.id,
      };
      const lancamentosNovos: Lancamento[] = detalheProfessor
        ? [
            ...(detalheProfessor.aulas > 0
              ? [{
                  ...baseProfessor,
                  id: `baixa-${conta.id}-aulas`,
                  descricao: `Aulas - ${detalheProfessor.professorNome}`,
                  tipoEntrada: "",
                  tipoSaida: "Aulas de Professores",
                  saida: detalheProfessor.aulas,
                }]
              : []),
            ...(detalheProfessor.combustivel > 0
              ? [{
                  ...baseProfessor,
                  id: `baixa-${conta.id}-combustivel`,
                  descricao: `Combustível - ${detalheProfessor.professorNome}`,
                  tipoEntrada: "",
                  tipoSaida: "Combustível de Professores",
                  saida: detalheProfessor.combustivel,
                }]
              : []),
            ...(detalheProfessor.pedagio > 0
              ? [{
                  ...baseProfessor,
                  id: `baixa-${conta.id}-pedagio`,
                  descricao: `Pedágio - ${detalheProfessor.professorNome}`,
                  tipoEntrada: "",
                  tipoSaida: "Pedágio de Professores",
                  saida: detalheProfessor.pedagio,
                }]
              : []),
            ...detalheProfessor.itensExtras.map((extra, indice) => ({
              ...baseProfessor,
              id: `baixa-${conta.id}-extra-${indice + 1}`,
              descricao: `${extra.descricao} - ${detalheProfessor.professorNome}`,
              tipoEntrada: "",
              tipoSaida: "Extras de Professores",
              saida: extra.valor,
            })),
          ]
        : [novoLancamento];
      if ((conta.taxaCartao ?? 0) > 0) {
        lancamentosNovos.push({
          id: "taxa-cartao-" + novoLancamento.id,
          dia: novoLancamento.dia,
          data: novoLancamento.data,
          competencia: novoLancamento.competencia,
          descricao: "Taxa de cartão - " + conta.descricao,
          tipoEntrada: "",
          tipoSaida: "Taxas de cartão",
          formaPagamento: novoLancamento.formaPagamento,
          entrada: 0,
          saida: conta.taxaCartao ?? 0,
          unidade: conta.unidade,
          origem: "manual",
          usuarioResponsavelId: usuarioAtual?.id,
          usuarioResponsavelNome: usuarioAtual?.nome,
        });
      }
      if (detalheProfessor) {
        try {
          const chave = "financeiro-cedep-professores";
          const dadosProfessores = JSON.parse(
            localStorage.getItem(chave) ??
              '{"professores":[],"lancamentos":[],"extras":[]}'
          );
          const idsLancamentos = new Set(detalheProfessor.lancamentoIds);
          const idsExtras = new Set(detalheProfessor.extraIds);
          const dataPagamento = conta.dataBaixa ?? dataBaixa;
          dadosProfessores.lancamentos = Array.isArray(dadosProfessores.lancamentos)
            ? dadosProfessores.lancamentos.map((item: { id: string }) =>
                idsLancamentos.has(item.id)
                  ? { ...item, pago: true, dataPagamento, contaPagarId: conta.id }
                  : item
              )
            : [];
          dadosProfessores.extras = Array.isArray(dadosProfessores.extras)
            ? dadosProfessores.extras.map((item: { id: string }) =>
                idsExtras.has(item.id)
                  ? { ...item, pago: true, dataPagamento, contaPagarId: conta.id }
                  : item
              )
            : [];
          localStorage.setItem(chave, JSON.stringify(dadosProfessores));
          window.dispatchEvent(
            new Event("financeiro-professores-atualizados")
          );
        } catch (erro) {
          console.error("Erro ao atualizar controle do professor:", erro);
        }
      }

      setLancamentos((atuais) =>
        mesclarLancamentosSemDuplicarMovimento(
          atuais,
          lancamentosNovos
        )
      );
    };

  const registrarReceitaSecretaria =
    (
      recebimento:
        RecebimentoCaixa
    ) => {
      const data =
        hojeISO();

      const novoLancamento: Lancamento =
        {
          id: `secretaria-${recebimento.id}`,
          dia:
            diaDaData(data),
          data,
          competencia:
            competenciaDaData(
              data
            ),
          descricao:
            `${recebimento.descricao} - ${recebimento.alunoNome}`,
          tipoEntrada:
            recebimento.tipoEntrada || "Mensalidade",
          tipoSaida: "",
          formaPagamento:
            recebimento.formaPagamento,
          entrada:
            recebimento.valor,
          saida: 0,
          unidade:
            recebimento.unidade,
          origem: "manual",
          caixaId: recebimento.caixaId,
          movimentoCaixaId: recebimento.movimentoCaixaId,
        };

      const lancamentosNovos: Lancamento[] = [novoLancamento];
      if ((recebimento.taxaCartao ?? 0) > 0) {
        lancamentosNovos.push({
          id: "taxa-cartao-" + recebimento.id,
          dia: novoLancamento.dia,
          data,
          competencia: novoLancamento.competencia,
          descricao: "Taxa de cartão - " + recebimento.alunoNome,
          tipoEntrada: "",
          tipoSaida: "Taxas de cartão",
          formaPagamento: recebimento.formaPagamento,
          entrada: 0,
          saida: recebimento.taxaCartao ?? 0,
          unidade: recebimento.unidade,
          origem: "manual",
          usuarioResponsavelId: usuarioAtual?.id,
          usuarioResponsavelNome: usuarioAtual?.nome,
        });
      }
      setLancamentos((atuais) =>
        mesclarLancamentosSemDuplicarMovimento(
          atuais,
          lancamentosNovos
        )
      );
    };

  const registrarPagamentoProfessor =
    async (
      pagamento:
        PagamentoProfessorFinanceiro
    ): Promise<boolean> => {
      if (!usuarioAtual) return false;

      try {
        const contasRemotas =
          (await carregarContasEstruturadas()) ?? [];
        const contasLocais: Conta[] = JSON.parse(
          localStorage.getItem(CHAVE_CONTAS) ?? "[]"
        );
        const contas = contasRemotas.length
          ? contasRemotas
          : contasLocais;

        const duplicada = contas.some(
          (conta) =>
            conta.origem === "professor" &&
            conta.status !== "Cancelado" &&
            conta.detalhamentoProfessor?.professorId === pagamento.professorId &&
            conta.detalhamentoProfessor?.competencia === pagamento.competencia &&
            (
              conta.detalhamentoProfessor?.lancamentoIds.some((id) =>
                pagamento.lancamentoIds.includes(id)
              ) ||
              conta.detalhamentoProfessor?.extraIds.some((id) =>
                pagamento.extraIds.includes(id)
              )
            )
        );

        if (duplicada) {
          alert(
            "Já existe uma conta a pagar gerada para estas atividades do professor."
          );
          return false;
        }

        const agora = new Date().toISOString();
        const novaConta: Conta = {
          id: pagamento.id,
          tipo: "pagar",
          descricao: `Pagamento professor ${pagamento.professorNome} - ${pagamento.competencia}`,
          valor: pagamento.valor,
          valorPago: 0,
          vencimento: pagamento.vencimento,
          categoria: "Pagamento de Professor",
          banco: pagamento.banco,
          unidade: pagamento.unidade,
          observacao:
            `Aulas: ${moeda(pagamento.aulas)} | Combustível: ${moeda(pagamento.combustivel)} | Pedágio: ${moeda(pagamento.pedagio)} | Extras: ${moeda(pagamento.extras)}`,
          status: "Pendente",
          origem: "professor",
          criadoPorId: usuarioAtual.id,
          atualizadoPorId: usuarioAtual.id,
          criadoEm: agora,
          atualizadoEm: agora,
          detalhamentoProfessor: {
            professorId: pagamento.professorId,
            professorNome: pagamento.professorNome,
            competencia: pagamento.competencia,
            aulas: pagamento.aulas,
            combustivel: pagamento.combustivel,
            pedagio: pagamento.pedagio,
            extras: pagamento.extras,
            itensExtras: pagamento.itensExtras,
            lancamentoIds: pagamento.lancamentoIds,
            extraIds: pagamento.extraIds,
          },
        };

        await salvarContaEstruturada(novaConta, usuarioAtual.id);
        const atualizadas = [
          ...contasLocais.filter((conta) => conta.id !== novaConta.id),
          novaConta,
        ];
        localStorage.setItem(CHAVE_CONTAS, JSON.stringify(atualizadas));
        window.dispatchEvent(new Event("financeiro-contas-atualizadas"));
        return true;
      } catch (erro) {
        console.error("Erro ao gerar conta do professor:", erro);
        alert(
          "Não foi possível gerar a conta a pagar do professor. Tente novamente."
        );
        return false;
      }
    };

  const registrarPagamentoCompromisso =
    (
      pagamento:
        PagamentoCompromisso
    ) => {
      const novoLancamento: Lancamento =
        {
          id: pagamento.id,
          dia:
            diaDaData(
              pagamento.data
            ),
          data: pagamento.data,
          competencia:
            competenciaDaData(
              pagamento.data
            ),
          descricao:
            pagamento.descricao,
          tipoEntrada: "",
          tipoSaida:
            pagamento.categoria,
          formaPagamento:
            pagamento.banco,
          entrada: 0,
          saida:
            pagamento.valor,
          unidade:
            pagamento.unidade,
          origem: "manual",
        };

      setLancamentos(
        (atuais) => {
          const existente = atuais.find(
            (item) => item.id === novoLancamento.id
          );
          if (
            existente &&
            JSON.stringify(existente) === JSON.stringify(novoLancamento)
          ) {
            return atuais;
          }
          return existente
            ? atuais.map((item) =>
                item.id === novoLancamento.id ? novoLancamento : item
              )
            : [...atuais, novoLancamento];
        }
      );
    };

  /* =======================================================
     ZERAR LANÇAMENTOS
  ======================================================= */

   /* =======================================================
     FILTROS
  ======================================================= */

  const lancamentosFiltrados =
    useMemo(() => {
      return lancamentosDashboard.filter(
        (item) => {
          const correspondeBusca =
            item.descricao
              .toLowerCase()
              .includes(
                busca.toLowerCase()
              );

          const correspondeTipo =
            filtroTipo ===
              "Todos" ||
            (filtroTipo ===
              "Entradas" &&
              item.entrada >
                0) ||
            (filtroTipo ===
              "Saídas" &&
              item.saida > 0);

          return (
            correspondeBusca &&
            correspondeTipo
          );
        }
      );
    }, [
      lancamentosDashboard,

      busca,

      filtroTipo,
    ]);

  const lancamentosOrdenados =
    useMemo(
      () =>
        ordenarLancamentosPorDataEfetiva(
          lancamentosFiltrados
        ),
      [lancamentosFiltrados]
    );

  const totalPaginasLancamentos =
    Math.max(
      1,
      Math.ceil(
        lancamentosOrdenados.length /
          itensPorPagina
      )
    );

  const lancamentosDaPagina =
    useMemo(() => {
      const inicio =
        (paginaLancamentos - 1) *
        itensPorPagina;

      return lancamentosOrdenados.slice(
        inicio,
        inicio + itensPorPagina
      );
    }, [
      lancamentosOrdenados,
      paginaLancamentos,
      itensPorPagina,
    ]);

  useEffect(() => {
    setPaginaLancamentos(1);
  }, [
    busca,
    filtroTipo,
    competenciaDashboard,
    itensPorPagina,
  ]);

  useEffect(() => {
    setPaginaLancamentos(
      (paginaAtual) =>
        Math.min(
          paginaAtual,
          totalPaginasLancamentos
        )
    );
  }, [
    totalPaginasLancamentos,
  ]);

  const receitas =
    lancamentosFinanceiros.filter(
      (item) =>
        item.entrada > 0
    );

  const despesas =
    lancamentosFinanceiros.filter(
      (item) =>
        item.saida > 0
    );

  const filtrarFinanceiro = (item: Lancamento) => {
    const buscaNormalizada = buscaFinanceira.trim().toLocaleLowerCase("pt-BR");
    const textoItem = [
      item.descricao,
      item.tipoEntrada,
      item.tipoSaida,
      item.formaPagamento,
      item.unidade,
    ].join(" ").toLocaleLowerCase("pt-BR");

    return (
      (!buscaNormalizada || textoItem.includes(buscaNormalizada)) &&
      (!dataInicialFinanceira || item.data >= dataInicialFinanceira) &&
      (!dataFinalFinanceira || item.data <= dataFinalFinanceira) &&
      (unidadeFinanceira === "Todas" || item.unidade === unidadeFinanceira) &&
      (pagamentoFinanceiro === "Todos" || item.formaPagamento === pagamentoFinanceiro)
    );
  };

  const receitasFiltradas = receitas.filter(filtrarFinanceiro);
  const despesasFiltradas = despesas.filter(filtrarFinanceiro);
  const totalReceitasFiltradas = receitasFiltradas.reduce(
    (total, item) => total + item.entrada,
    0
  );
  const totalDespesasFiltradas = despesasFiltradas.reduce(
    (total, item) => total + item.saida,
    0
  );
  const unidadesFinanceiras = normalizarListaUnidades(
    lancamentosFinanceiros.map((item) => item.unidade).filter(Boolean)
  );
  const pagamentosFinanceiros = Array.from(
    new Set(lancamentosFinanceiros.map((item) => item.formaPagamento).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, "pt-BR"));

  const modulosDoSistema = [
    "Dashboard",

    "Cadastros",

    "Professores",

    "Matrículas e Turmas",

    "Registro de Presença",

    "Secretaria e Caixa",

    "Documentos",

    "Receitas",

    "Despesas",

    "Contas a Receber",

    "Contas a Pagar",

    "Compromissos Mensais",

    "Despesas Pessoais",

    "Bancos",

    "Investimentos",

    "Importar Excel",

    "Relatórios",

    "Gestão e Fechamento",

    "Configurações",

    "Nuvem e Backup",

    "Usuários",
  ];

  const menu = [
    "Início",
    ...modulosDoSistema,
  ].filter((item) =>
    usuarioAtual
      ? item === "Início" || podeAcessar(
          usuarioAtual,
          item
        )
      : false
  );

  const concluirEntrada =
    async (
      usuario: UsuarioSessao
    ) => {
      if (
        supabaseConfigurado
      ) {
        const alterou =
          await prepararSincronizacaoInicial(
            usuario.id,
            usuario.perfil !==
              "Consulta",
            usuario.perfil
          );

        if (alterou && recarregarUmaVezAposSincronizacao()) {
          return;
        }
      }

      setUsuarioAtual(usuario);
      setPagina("Início");
    };

  useEffect(() => {
    if (!usuarioAtual) return;
    if (pagina === "Dashboard" && !podeAcessar(usuarioAtual, "Dashboard")) {
      setPagina("Início");
      return;
    }
    if (pagina !== "Início" && !podeAcessar(usuarioAtual, pagina)) {
      setPagina("Início");
    }
  }, [pagina, usuarioAtual]);

  /* =======================================================
     INTERFACE
  ======================================================= */

  if (verificandoAcesso) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background:
            "#101a2d",
          color: "white",
          fontFamily:
            "Arial, Helvetica, sans-serif",
        }}
      >
        Verificando acesso...
      </div>
    );
  }

  if (!usuarioAtual) {
    if (supabaseConfigurado) {
      return (
        <TelaLoginOnline
          onEntrar={async (
            usuario
          ) => {
            await concluirEntrada(
              usuario
            );
          }}
        />
      );
    }

    return (
      <TelaLogin
        onEntrar={async (
          usuario
        ) => {
          await concluirEntrada(
            usuario
          );
        }}
      />
    );
  }

  return (
    <div
      className="erp-app"
      style={estilos.app}
    >
      <header
        className="erp-topo-mobile notranslate"
        lang="pt-BR"
        translate="no"
      >
        <button
          type="button"
          className="erp-menu-mobile-botao"
          aria-label={
            menuMobileAberto
              ? "Fechar menu"
              : "Abrir menu"
          }
          aria-expanded={
            menuMobileAberto
          }
          onClick={() =>
            setMenuMobileAberto(
              (aberto) =>
                !aberto
            )
          }
        >
          <span />
          <span />
          <span />
        </button>

        <img
          src="/logo-cedep-branca.png"
          alt="CEDEP Cursos"
        />

        <div>
          <strong>
            {pagina}
          </strong>
          <span>
            {usuarioAtual.nome}
          </span>
        </div>
      </header>

      {menuMobileAberto && (
        <button
          type="button"
          className="erp-menu-mobile-fundo"
          aria-label="Fechar menu"
          onClick={() =>
            setMenuMobileAberto(
              false
            )
          }
        />
      )}

      {/* MENU */}

      <aside
        className={`erp-sidebar notranslate${
          menuMobileAberto
            ? " erp-sidebar-aberta"
            : ""
        }`}
        lang="pt-BR"
        translate="no"
        style={
          estilos.sidebar
        }
      >
        <div
          style={{
            marginBottom: 35,
          }}
        >
          <img
            src="/logo-cedep-branca.png"
            alt="CEDEP Cursos"
            style={estilos.logoSidebar}
          />

          <h2
            style={{
              margin: "18px 0 0",

              fontSize: 20,
            }}
          >
            Sistema Financeiro
          </h2>

          <p
            style={
              estilos.subtituloMenu
            }
          >
            CEDEP | Treinei, Passei!
          </p>
        </div>

        <nav
          aria-label="Menu principal do ERP"
        >
          {menu.map(
            (item) => (
              <button
                key={item}
                type="button"
                lang="pt-BR"
                translate="no"
                onClick={() => {
                  setPagina(
                    item
                  );

                  setMenuMobileAberto(
                    false
                  );

                  if (
                    item !==
                      "Receitas" &&
                    item !==
                      "Despesas"
                  ) {
                    cancelarEdicao();
                  }
                }}
                style={{
                  ...estilos.botaoMenu,

                  background:
                    pagina ===
                    item
                      ? "#ed232b"
                      : "transparent",
                }}
              >
                {item === "Início" && quantidadeNotificacoes > 0
                  ? "🔔 Início (" + quantidadeNotificacoes + ")"
                  : item}
              </button>
            )
          )}
        </nav>

        <div
          style={
            estilos.usuarioSidebar
          }
        >
          <strong>
            {usuarioAtual.nome}
          </strong>

          <span>
            {usuarioAtual.perfil}
          </span>

          <button
            onClick={async () => {
              await encerrarSessaoOnline();

              setUsuarioAtual(
                null
              );

              setPagina(
                "Dashboard"
              );
            }}
            style={
              estilos.botaoSair
            }
          >
            Sair
          </button>
        </div>
      </aside>

      {/* CONTEÚDO */}

      <main
        className="erp-conteudo"
        style={
          estilos.conteudo
        }
      >
        {pagina === "Início" && (
          <Inicio
            usuario={usuarioAtual}
            modulos={modulosDoSistema}
            onAbrir={setPagina}
            onQuantidadeAlterada={setQuantidadeNotificacoes}
            onAbrirContaPagar={(contaId) => {
              setContaPagarInicialId(contaId);
              setPagina("Contas a Pagar");
            }}
            onAbrirDespesaPessoal={(ocorrenciaId) => {
              setOcorrenciaInicialId(ocorrenciaId);
              setPagina("Compromissos Mensais");
            }}
          />
        )}

        {/* DASHBOARD */}

        {pagina ===
          "Dashboard" && (
          <>
            <Cabecalho
              titulo="Dashboard Financeiro"
              subtitulo="Visão geral das suas finanças"
            />

            <section
              style={
                estilos.dashboardToolbar
              }
            >
              <div
                style={
                  estilos.marcaDashboard
                }
              >
                <img
                  src="/logo-cedep.png"
                  alt="CEDEP Cursos"
                  style={
                    estilos.logoDashboard
                  }
                />

                <div>
                  <strong>
                    Período do Dashboard
                  </strong>

                  <div
                    style={
                      estilos.textoCinza
                    }
                  >
                    Os indicadores e a
                    tabela seguem a
                    competência escolhida.
                  </div>
                </div>
              </div>

              <div
                style={
                  estilos.controlesDashboard
                }
              >
                <label
                  style={
                    estilos.campoPeriodo
                  }
                >
                  <strong>
                    Competência
                  </strong>

                  <select
                    value={
                      competenciaDashboard
                    }
                    onChange={(evento) =>
                      setCompetenciaDashboard(
                        evento.target.value
                      )
                    }
                    style={estilos.input}
                  >
                    <option value="Todas">
                      Todos os períodos
                    </option>

                    {competenciasDashboard.map(
                      (competencia) => (
                        <option
                          key={
                            competencia
                          }
                          value={
                            competencia
                          }
                        >
                          {competencia}
                        </option>
                      )
                    )}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() =>
                    setValoresDashboardOcultos(
                      (ocultos) =>
                        !ocultos
                    )
                  }
                  aria-label={
                    valoresDashboardOcultos
                      ? "Mostrar valores do Dashboard"
                      : "Ocultar valores do Dashboard"
                  }
                  title={
                    valoresDashboardOcultos
                      ? "Mostrar valores"
                      : "Ocultar valores"
                  }
                  style={
                    estilos.botaoPrivacidade
                  }
                >
                  <span
                    aria-hidden="true"
                    style={{
                      fontSize: 20,
                    }}
                  >
                    {valoresDashboardOcultos
                      ? "◉"
                      : "👁"}
                  </span>

                  {valoresDashboardOcultos
                    ? "Mostrar valores"
                    : "Ocultar valores"}
                </button>
              </div>
            </section>

            <section
              style={estilos.cards}
            >
              <Card
                titulo="Saldo do período"
                valor={
                  valoresDashboardOcultos
                    ? "••••••"
                    : moeda(
                        saldoRealDashboard
                      )
                }
                corValor={saldoRealDashboard >= 0 ? "#2563eb" : "#dc2626"}
              />

              <Card
                titulo="Entradas"
                valor={
                  valoresDashboardOcultos
                    ? "••••••"
                    : moeda(
                        entradasDashboard
                      )
                }
                corValor="#2563eb"
              />

              <Card
                titulo="Saídas"
                valor={
                  valoresDashboardOcultos
                    ? "••••••"
                    : moeda(
                        saidasDashboard
                      )
                }
                corValor="#dc2626"
              />

              <Card
                titulo="Lançamentos"
                valor={String(
                  lancamentosDashboard.length
                )}
              />

              <Card
                titulo="Investimentos no período"
                valor={
                  valoresDashboardOcultos
                    ? "••••••"
                    : moeda(patrimonioInvestidoDashboard)
                }
                corValor="#7c3aed"
              />

              <Card
                titulo="Despesas pessoais pagas"
                valor={
                  valoresDashboardOcultos
                    ? "••••••"
                    : moeda(
                        despesasPessoaisDashboard
                      )
                }
              />
            </section>

            <section
              style={
                estilos.gradeDashboard
              }
            >
              <div
                style={
                  estilos.caixa
                }
              >
                <h2>
                  {competenciaDashboard ===
                  "Todas"
                    ? "Comparativo mensal"
                    : "Fluxo de caixa diário"}
                </h2>

                <GraficoFluxo
                  pontos={
                    fluxoDashboard
                  }
                />
              </div>

              <div
                style={
                  estilos.caixa
                }
              >
                <h2>
                  Resumo
                </h2>

                <Resumo
                  nome="Entradas"
                  valor={
                    valoresDashboardOcultos
                      ? "••••••"
                      : moeda(
                          entradasDashboard
                        )
                  }
                />

                <Resumo
                  nome="Saídas"
                  valor={
                    valoresDashboardOcultos
                      ? "••••••"
                      : moeda(
                          saidasDashboard
                        )
                  }
                />

                <Resumo
                  nome="Despesas pessoais pagas"
                  valor={
                    valoresDashboardOcultos
                      ? "••••••"
                      : moeda(despesasPessoaisDashboard)
                  }
                />
                <Resumo
                  nome="Investimentos"
                  valor={
                    valoresDashboardOcultos
                      ? "••••••"
                      : moeda(investimentosLiquidosDashboard)
                  }
                />
                <Resumo
                  nome="Resultado"
                  valor={
                    valoresDashboardOcultos
                      ? "••••••"
                      : moeda(
                          saldoRealDashboard
                        )
                  }
                />
              </div>
            </section>

            <section style={{ ...estilos.caixa, marginTop: 22 }}>
              <h2>Resumo por unidade</h2>
              <p style={estilos.textoCinza}>
                Valores calculados conforme a competência selecionada no Dashboard.
              </p>
              {resumoUnidadesDashboard.length === 0 ? (
                <div style={estilos.vazio}>Nenhuma movimentação encontrada.</div>
              ) : (
                <div style={{ overflowX: "auto", marginTop: 18 }}>
                  <table style={{ width: "100%", minWidth: 650, borderCollapse: "collapse" }}>
                    <thead>
                      <tr>
                        <th style={estilos.th}>Unidade</th>
                        <th style={estilos.th}>Entradas</th>
                        <th style={estilos.th}>Saídas</th>
                        <th style={estilos.th}>Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resumoUnidadesDashboard.map((item) => (
                        <tr key={item.unidade}>
                          <td style={estilos.td}><strong>{item.unidade}</strong></td>
                          <td style={{ ...estilos.td, color: "#2563eb" }}>
                            {valoresDashboardOcultos ? "••••••" : moeda(item.entradas)}
                          </td>
                          <td style={{ ...estilos.td, color: "#dc2626" }}>
                            {valoresDashboardOcultos ? "••••••" : moeda(item.saidas)}
                          </td>
                          <td style={{ ...estilos.td, color: item.saldo >= 0 ? "#2563eb" : "#dc2626", fontWeight: 700 }}>
                            {valoresDashboardOcultos ? "••••••" : moeda(item.saldo)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr style={{ background: "#eef2f7", borderTop: "2px solid #101a2d" }}>
                        <td style={estilos.td}><strong>Total geral</strong></td>
                        <td style={{ ...estilos.td, color: "#2563eb", fontWeight: 800 }}>
                          {valoresDashboardOcultos ? "••••••" : moeda(totalResumoUnidadesDashboard.entradas)}
                        </td>
                        <td style={{ ...estilos.td, color: "#dc2626", fontWeight: 800 }}>
                          {valoresDashboardOcultos ? "••••••" : moeda(totalResumoUnidadesDashboard.saidas)}
                        </td>
                        <td style={{ ...estilos.td, color: totalResumoUnidadesDashboard.saldo >= 0 ? "#2563eb" : "#dc2626", fontWeight: 800 }}>
                          {valoresDashboardOcultos ? "••••••" : moeda(totalResumoUnidadesDashboard.saldo)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            <section
              style={
                estilos.caixaLancamentos
              }
            >
              <h2>
                Lançamentos do período
              </h2>

              <Filtros
                busca={busca}

                setBusca={
                  setBusca
                }

                filtroTipo={
                  filtroTipo
                }

                setFiltroTipo={
                  setFiltroTipo
                }
              />

              {lancamentosFiltrados.length ===
              0 ? (
                <div
                  style={
                    estilos.vazio
                  }
                >
                  Nenhum lançamento encontrado.
                </div>
              ) : (
                <Tabela
                  lancamentos={
                    lancamentosDaPagina
                  }

                  editarLancamento={
                    editarLancamento
                  }

                  excluirLancamento={
                    excluirLancamento
                  }
                  estornarLancamento={estornarLancamento}

                  ocultarValores={
                    valoresDashboardOcultos
                  }
                />
              )}

              {lancamentosFiltrados.length >
                0 && (
                <div
                  style={
                    estilos.paginacao
                  }
                >
                  <div
                    style={
                      estilos.resumoPaginacao
                    }
                  >
                    Exibindo{" "}
                    {Math.min(
                      (paginaLancamentos -
                        1) *
                        itensPorPagina +
                        1,
                      lancamentosFiltrados.length
                    )}{" "}
                    a{" "}
                    {Math.min(
                      paginaLancamentos *
                        itensPorPagina,
                      lancamentosFiltrados.length
                    )}{" "}
                    de{" "}
                    {
                      lancamentosFiltrados.length
                    }{" "}
                    lançamentos
                  </div>

                  <label
                    style={
                      estilos.itensPorPagina
                    }
                  >
                    <span>
                      Por página
                    </span>
                    <select
                      value={
                        itensPorPagina
                      }
                      onChange={(
                        evento
                      ) =>
                        setItensPorPagina(
                          Number(
                            evento
                              .target
                              .value
                          )
                        )
                      }
                      style={
                        estilos.selectPaginacao
                      }
                    >
                      <option
                        value={10}
                      >
                        10
                      </option>
                      <option
                        value={15}
                      >
                        15
                      </option>
                    </select>
                  </label>

                  <div
                    style={
                      estilos.botoesPaginacao
                    }
                  >
                    <button
                      onClick={() =>
                        setPaginaLancamentos(
                          (atual) =>
                            Math.max(
                              atual -
                                1,
                              1
                            )
                        )
                      }
                      disabled={
                        paginaLancamentos ===
                        1
                      }
                      style={{
                        ...estilos.botaoPagina,
                        opacity:
                          paginaLancamentos ===
                          1
                            ? 0.45
                            : 1,
                      }}
                    >
                      Anterior
                    </button>
                    <strong>
                      Página{" "}
                      {
                        paginaLancamentos
                      }{" "}
                      de{" "}
                      {
                        totalPaginasLancamentos
                      }
                    </strong>
                    <button
                      onClick={() =>
                        setPaginaLancamentos(
                          (atual) =>
                            Math.min(
                              atual +
                                1,
                              totalPaginasLancamentos
                            )
                        )
                      }
                      disabled={
                        paginaLancamentos ===
                        totalPaginasLancamentos
                      }
                      style={{
                        ...estilos.botaoPagina,
                        opacity:
                          paginaLancamentos ===
                          totalPaginasLancamentos
                            ? 0.45
                            : 1,
                      }}
                    >
                      Próxima
                    </button>
                  </div>
                </div>
              )}
            </section>
          </>
        )}

        {/* RECEITAS */}

        {pagina ===
          "Cadastros" && (
          <Cadastros
            usuarioAtual={usuarioAtual}
            onAbrirContasReceber={(contaId) => {
              setContaReceberInicialId(contaId);
              setPagina("Contas a Receber");
            }}
          />
        )}

        {pagina ===
          "Professores" && (
          <Professores
            perfil={
              usuarioAtual.perfil
            }
            onRegistrarPagamento={
              registrarPagamentoProfessor
            }
          />
        )}

        {pagina ===
          "Matrículas e Turmas" && (
          <Academico
            usuarioAtual={usuarioAtual}
          />
        )}

        {pagina ===
          "Registro de Presença" && (
          <Presenca
            usuarioAtual={usuarioAtual}
          />
        )}

        {pagina ===
          "Secretaria e Caixa" && (
          <Secretaria
            usuarioAtual={usuarioAtual}
            onRegistrarReceita={
              registrarReceitaSecretaria
            }
            onEstornarMovimento={estornarMovimentoDaSecretaria}
            onExcluirMovimento={excluirMovimentoDaSecretaria}
          />
        )}

        {pagina ===
          "Documentos" && (
          <Documentos usuarioAtual={usuarioAtual} />
        )}

        {pagina ===
          "Receitas" && (
          <>
            <Cabecalho
              titulo="Receitas"

              subtitulo="Cadastro e controle de entradas"
            />

            <FormularioLancamento
              tipo="Entrada"

              configuracoes={
                configuracoes
              }

              formulario={
                formulario
              }

              setFormulario={
                setFormulario
              }

              salvar={() =>
                salvarLancamentoManual(
                  "Entrada"
                )
              }

              editando={Boolean(
                lancamentoEditando
              )}

              cancelarEdicao={
                cancelarEdicao
              }
            />

            <section
              style={{
                ...estilos.caixa,

                marginTop: 25,
              }}
            >
              <h2>
                Receitas cadastradas
              </h2>

              <FiltrosFinanceiros
                busca={buscaFinanceira}
                setBusca={setBuscaFinanceira}
                dataInicial={dataInicialFinanceira}
                setDataInicial={setDataInicialFinanceira}
                dataFinal={dataFinalFinanceira}
                setDataFinal={setDataFinalFinanceira}
                unidade={unidadeFinanceira}
                setUnidade={setUnidadeFinanceira}
                pagamento={pagamentoFinanceiro}
                setPagamento={setPagamentoFinanceiro}
                unidades={unidadesFinanceiras}
                pagamentos={pagamentosFinanceiros}
              />

              <div style={estilos.resumoFiltrosFinanceiros}>
                <Card titulo="Receitas encontradas" valor={String(receitasFiltradas.length)} />
                {usuarioAtual.perfil !== "Secretaria" && (
                  <Card titulo="Total das receitas" valor={moeda(totalReceitasFiltradas)} corValor="#2563eb" />
                )}
              </div>

              {receitasFiltradas.length ===
              0 ? (
                <p
                  style={
                    estilos.textoCinza
                  }
                >
                  Nenhuma receita encontrada com os filtros informados.
                </p>
              ) : (
                <Tabela
                  lancamentos={ordenarLancamentosPorDataEfetiva(
                    receitasFiltradas
                  )}
                  paginar
                  rotuloData="Data do recebimento"

                  editarLancamento={
                    editarLancamento
                  }

                  excluirLancamento={
                    excluirLancamento
                  }
                  estornarLancamento={estornarLancamento}
                />
              )}
            </section>
          </>
        )}

        {/* DESPESAS */}

        {pagina ===
          "Despesas" && (
          <>
            <Cabecalho
              titulo="Despesas"

              subtitulo="Cadastro e controle de saídas"
            />

            <FormularioLancamento
              tipo="Saída"

              configuracoes={
                configuracoes
              }

              formulario={
                formulario
              }

              setFormulario={
                setFormulario
              }

              salvar={() =>
                salvarLancamentoManual(
                  "Saída"
                )
              }

              editando={Boolean(
                lancamentoEditando
              )}

              classificacaoEdicao={classificacaoEdicao}
              setClassificacaoEdicao={setClassificacaoEdicao}
              podeReclassificar={
                usuarioAtual.perfil === "Administrador" &&
                Boolean(lancamentoEditando)
              }

              cancelarEdicao={
                cancelarEdicao
              }
            />

            <section
              style={{
                ...estilos.caixa,

                marginTop: 25,
              }}
            >
              <h2>
                Despesas cadastradas
              </h2>

              <FiltrosFinanceiros
                busca={buscaFinanceira}
                setBusca={setBuscaFinanceira}
                dataInicial={dataInicialFinanceira}
                setDataInicial={setDataInicialFinanceira}
                dataFinal={dataFinalFinanceira}
                setDataFinal={setDataFinalFinanceira}
                unidade={unidadeFinanceira}
                setUnidade={setUnidadeFinanceira}
                pagamento={pagamentoFinanceiro}
                setPagamento={setPagamentoFinanceiro}
                unidades={unidadesFinanceiras}
                pagamentos={pagamentosFinanceiros}
              />

              <div style={estilos.resumoFiltrosFinanceiros}>
                <Card titulo="Despesas encontradas" valor={String(despesasFiltradas.length)} />
                {usuarioAtual.perfil !== "Secretaria" && (
                  <Card titulo="Total das despesas" valor={moeda(totalDespesasFiltradas)} corValor="#dc2626" />
                )}
              </div>

              {despesasFiltradas.length ===
              0 ? (
                <p
                  style={
                    estilos.textoCinza
                  }
                >
                  Nenhuma despesa encontrada com os filtros informados.
                </p>
              ) : (
                <Tabela
                  lancamentos={ordenarLancamentosPorDataEfetiva(
                    despesasFiltradas
                  )}
                  paginar
                  rotuloData="Data do pagamento"

                  editarLancamento={
                    editarLancamento
                  }

                  excluirLancamento={
                    excluirLancamento
                  }
                  estornarLancamento={estornarLancamento}
                />
              )}
            </section>
          </>
        )}

        {/* CONTAS */}

        {pagina ===
          "Contas a Receber" && (
          <Contas
            tipo="receber"
            contaInicialId={contaReceberInicialId}
            onConsumirContaInicial={() => setContaReceberInicialId(null)}

            onBaixar={
              baixarContaFinanceira
            }
            onEstornar={estornarContaFinanceira}
            usuarioAtual={
              usuarioAtual
            }
            onAbrirCaixa={() => setPagina("Secretaria e Caixa")}
          />
        )}

        {pagina ===
          "Contas a Pagar" && (
          <Contas
            tipo="pagar"
            contaInicialId={contaPagarInicialId}
            onConsumirContaInicial={() => setContaPagarInicialId(null)}

            onBaixar={
              baixarContaFinanceira
            }
            onEstornar={estornarContaFinanceira}
            usuarioAtual={
              usuarioAtual
            }
            onAbrirCaixa={() => setPagina("Secretaria e Caixa")}
          />
        )}

        {/* BANCOS */}

        {pagina ===
          "Bancos" && (
          <>
            <Cabecalho
              titulo="Bancos"

              subtitulo="Resumo financeiro por banco e forma de pagamento"
            />

            <section style={{ ...estilos.caixa, marginBottom: 25 }}>
              <h2 style={{ marginTop: 0 }}>Filtros de bancos e cartões</h2>
              <div style={estilos.filtrosBancos}>
                <label style={estilos.campoGrupo}>
                  <strong>Competência</strong>
                  <select
                    value={competenciaBancos}
                    onChange={(evento) => {
                      setCompetenciaBancos(evento.target.value);
                      setBancoSelecionado(null);
                    }}
                    style={estilos.input}
                  >
                    <option value="Todas">Todas</option>
                    {competenciasBancos.map((item) => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                </label>
                <label style={estilos.campoGrupo}>
                  <strong>Data inicial</strong>
                  <input
                    type="date"
                    value={dataInicialBancos}
                    onChange={(evento) => {
                      setDataInicialBancos(evento.target.value);
                      setBancoSelecionado(null);
                    }}
                    style={estilos.input}
                  />
                </label>
                <label style={estilos.campoGrupo}>
                  <strong>Data final</strong>
                  <input
                    type="date"
                    value={dataFinalBancos}
                    onChange={(evento) => {
                      setDataFinalBancos(evento.target.value);
                      setBancoSelecionado(null);
                    }}
                    style={estilos.input}
                  />
                </label>
                <label style={estilos.campoGrupo}>
                  <strong>Unidade</strong>
                  <select
                    value={unidadeBancos}
                    onChange={(evento) => {
                      setUnidadeBancos(evento.target.value);
                      setBancoSelecionado(null);
                    }}
                    style={estilos.input}
                  >
                    <option value="Todas">Todas</option>
                    {unidadesDisponiveisBancos.map((item) => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ ...estilos.botoes, marginTop: 18 }}>
                <button onClick={limparFiltrosBancos} style={estilos.botaoSecundario}>
                  Limpar filtros
                </button>
                <span style={estilos.textoCinza}>
                  {lancamentosBancos.length} movimentação(ões) encontrada(s)
                </span>
              </div>
            </section>

            {resumoBancos.length ===
            0 ? (
              <section
                style={
                  estilos.caixa
                }
              >
                <h2>
                  Nenhuma movimentação
                </h2>

                <p
                  style={
                    estilos.textoCinza
                  }
                >
                  Os bancos aparecerão automaticamente quando houver lançamentos.
                </p>
              </section>
            ) : (
              <>
                <section
                  style={
                    estilos.cardsBancos
                  }
                >
                  {resumoBancos.map(
                    (banco) => (
                      <div
                        key={
                          banco.chave
                        }

                        style={
                          estilos.cardBanco
                        }
                      >
                        <div
                          style={
                            estilos.iconeBanco
                          }
                        >
                          {banco.chave === "INFINITY_PAY" ? "💳" : "🏦"}
                        </div>

                        <h2>
                          {
                            banco.nome
                          }
                        </h2>

                        <span
                          style={
                            estilos.textoCinza
                          }
                        >
                          {
                            banco.quantidade
                          }{" "}
                          movimentações
                        </span>

                        <ResumoBancoLinha
                          nome="Entradas"

                          valor={moeda(
                            banco.entradas
                          )}
                        />

                        {banco.chave === "INFINITY_PAY" && (
                          <>
                            <ResumoBancoLinha
                              nome="Recebido por Pix"
                              valor={moeda(banco.entradasPix)}
                            />
                            <ResumoBancoLinha
                              nome="Recebido por cartões"
                              valor={moeda(banco.entradasCartao)}
                            />
                          </>
                        )}

                        <ResumoBancoLinha
                          nome="Saídas"

                          valor={moeda(
                            banco.saidas
                          )}
                        />

                        <ResumoBancoLinha
                          nome="Saídas pessoais"
                          valor={moeda(banco.saidasPessoais)}
                        />

                        <ResumoBancoLinha
                          nome="Investimentos"
                          valor={moeda(banco.investimentos)}
                        />

                        <div
                          style={
                            estilos.saldoBanco
                          }
                        >
                          <span>
                            Saldo disponível
                          </span>

                          <strong>
                            {moeda(
                              banco.saldo
                            )}
                          </strong>
                        </div>

                        <button
                          onClick={() =>
                            setBancoSelecionado(
                              banco.chave
                            )
                          }

                          style={
                            estilos.botaoVer
                          }
                        >
                          Ver movimentações
                        </button>
                      </div>
                    )
                  )}
                </section>

                <section
                  style={{
                    ...estilos.caixa,

                    marginTop: 25,
                  }}
                >
                  <div
                    style={
                      estilos.topoBanco
                    }
                  >
                    <h2>
                      {bancoSelecionado
                        ? `Movimentações — ${nomeBancoSelecionado}`
                        : "Movimentações por banco"}
                    </h2>

                    {bancoSelecionado && (
                      <button
                        onClick={() =>
                          setBancoSelecionado(
                            null
                          )
                        }

                        style={
                          estilos.botaoSecundario
                        }
                      >
                        Limpar seleção
                      </button>
                    )}
                  </div>

                  {!bancoSelecionado ? (
                    <div
                      style={
                        estilos.vazio
                      }
                    >
                      Selecione um banco.
                    </div>
                  ) : (
                    <Tabela
                      lancamentos={ordenarLancamentosPorDataEfetiva(
                        movimentacoesBanco
                      )}

                      paginar

                      editarLancamento={
                        editarLancamento
                      }

                      excluirLancamento={
                        excluirLancamento
                      }
                  estornarLancamento={estornarLancamento}
                    />
                  )}
                </section>
              </>
            )}
          </>
        )}

        {/* IMPORTAÇÃO */}

        {pagina ===
          "Importar Excel" && (
          <>
            <Cabecalho
              titulo="Importar Excel"

              subtitulo="Importação das planilhas financeiras"
            />

            <section
              style={
                estilos.caixa
              }
            >
              <h2>
                Importar planilha financeira
              </h2>

              <p
                style={
                  estilos.textoCinza
                }
              >
                O arquivo deve ter o mês e o ano no nome. Exemplo:
                <strong>
                  {" "}
                  JULHO 2026.xlsx
                </strong>
              </p>

              <div
                style={
                  estilos.botoes
                }
              >
                <label
                  style={
                    estilos.botaoVermelho
                  }
                >
                  Selecionar arquivo XLSX

                  <input
                    type="file"

                    accept=".xlsx,.xls"

                    style={{
                      display:
                        "none",
                    }}

                    onChange={(
                      evento
                    ) => {
                      const arquivo =
                        evento.target
                          .files?.[0];

                      if (
                        arquivo
                      ) {
                        importarExcel(
                          arquivo
                        );
                      }

                      evento.target.value =
                        "";
                    }}
                  />
                </label>

                {preVisualizacao.length >
                  0 && (
                  <>
                    <button
                      onClick={
                        confirmarImportacao
                      }

                      style={
                        estilos.botaoConfirmar
                      }
                    >
                      Confirmar importação
                    </button>

                    <button
                      onClick={
                        cancelarImportacao
                      }

                      style={
                        estilos.botaoSecundario
                      }
                    >
                      Cancelar
                    </button>
                  </>
                )}
              </div>

              {(arquivoNome ||
                mensagem) && (
                <div
                  style={
                    estilos.status
                  }
                >
                  {arquivoNome && (
                    <div>
                      <strong>
                        Arquivo:
                      </strong>{" "}
                      {
                        arquivoNome
                      }
                    </div>
                  )}

                  <div>
                    <strong>
                      Status:
                    </strong>{" "}
                    {mensagem}
                  </div>
                </div>
              )}

              {preVisualizacao.length >
                0 && (
                <>
                  <div
                    style={
                      estilos.cardsImportacao
                    }
                  >
                    <MiniCard
                      titulo="Lançamentos"

                      valor={String(
                        preVisualizacao.length
                      )}
                    />

                    <MiniCard
                      titulo="Entradas"

                      valor={moeda(
                        previewEntradas
                      )}
                    />

                    <MiniCard
                      titulo="Saídas"

                      valor={moeda(
                        previewSaidas
                      )}
                    />

                    <MiniCard
                      titulo="Saldo"

                      valor={moeda(
                        previewSaldo
                      )}
                    />
                  </div>

                  <Tabela
                    lancamentos={preVisualizacao.slice(
                      0,
                      50
                    )}
                  />
                </>
              )}

              <div
                style={{
                  marginTop: 40,
                }}
              >
                <h2>
                  Arquivos já importados
                </h2>

                {importacoes.map(
                  (
                    item,
                    indice
                  ) => (
                    <div
                      key={`${item.nomeArquivo}-${indice}`}

                      style={
                        estilos.importacaoSalva
                      }
                    >
                      <strong>
                        {
                          item.nomeArquivo
                        }
                      </strong>

                      <span>
                        {
                          item.dataImportacao
                        }
                      </span>
                    </div>
                  )
                )}
              </div>
            </section>
          </>
        )}

        {/* RELATÓRIOS */}

        {pagina ===
          "Relatórios" && (
          <Relatorios
            lancamentos={
              lancamentosFinanceiros
            }
          />
        )}

        {pagina ===
          "Compromissos Mensais" && (
          <CompromissosMensais
            usuarioAtual={
              usuarioAtual
            }
            onRegistrarPagamento={
              registrarPagamentoCompromisso
            }
            onAbrirContasPagar={() =>
              setPagina("Contas a Pagar")
            }
            ocorrenciaInicialId={ocorrenciaInicialId}
            onConsumirOcorrenciaInicial={() => setOcorrenciaInicialId(null)}
          />
        )}

        {pagina === "Despesas Pessoais" && (
          <DespesasPessoais />
        )}

        {pagina === "Investimentos" && (
          <Investimentos usuarioAtual={usuarioAtual} />
        )}

        {pagina ===
          "Gestão e Fechamento" && (
          <GestaoFinanceira
            usuarioAtual={
              usuarioAtual
            }
          />
        )}

        {/* CONFIGURAÇÕES */}

        {pagina ===
          "Configurações" && (
          <Configuracoes />
        )}

        {/* NUVEM E BACKUP */}

        {pagina ===
          "Nuvem e Backup" && (
          <Nuvem />
        )}

        {/* USUÁRIOS E PERMISSÕES */}

        {pagina ===
          "Usuários" && (
          <Usuarios
            usuarioAtual={
              usuarioAtual
            }
          />
        )}
      </main>
    </div>
  );
}

/* =========================================================
   GRÁFICO DO DASHBOARD
========================================================= */

function GraficoFluxo({
  pontos,
}: {
  pontos: PontoFluxo[];
}) {
  const moeda = (
    valor: number
  ) =>
    valor.toLocaleString(
      "pt-BR",
      {
        style: "currency",
        currency: "BRL",
      }
    );

  if (pontos.length === 0) {
    return (
      <div
        style={
          estilos.areaGrafico
        }
      >
        O gráfico aparecerá quando
        houver movimentações no
        período selecionado.
      </div>
    );
  }

  const maiorValor = Math.max(
    ...pontos.flatMap(
      (ponto) => [
        ponto.entradas,
        ponto.saidas,
      ]
    ),
    1
  );

  return (
    <div>
      <div
        style={
          estilos.legendaGrafico
        }
      >
        <span>
          <i
            style={{
              ...estilos.marcadorLegenda,
              background:
                "#15803d",
            }}
          />
          Entradas
        </span>

        <span>
          <i
            style={{
              ...estilos.marcadorLegenda,
              background:
                "#ed232b",
            }}
          />
          Saídas
        </span>
      </div>

      <div
        style={
          estilos.graficoScroll
        }
      >
        <div
          style={{
            ...estilos.graficoBarras,
            minWidth: Math.max(
              540,
              pontos.length * 58
            ),
          }}
        >
          {pontos.map(
            (ponto) => (
              <div
                key={
                  ponto.chave
                }
                style={
                  estilos.grupoBarra
                }
              >
                <div
                  style={
                    estilos.barras
                  }
                >
                  <div
                    title={`Entradas: ${moeda(
                      ponto.entradas
                    )}`}
                    style={{
                      ...estilos.barraEntrada,
                      height: `${Math.max(
                        ponto.entradas >
                          0
                          ? 5
                          : 0,
                        (ponto.entradas /
                          maiorValor) *
                          100
                      )}%`,
                    }}
                  />

                  <div
                    title={`Saídas: ${moeda(
                      ponto.saidas
                    )}`}
                    style={{
                      ...estilos.barraSaida,
                      height: `${Math.max(
                        ponto.saidas > 0
                          ? 5
                          : 0,
                        (ponto.saidas /
                          maiorValor) *
                          100
                      )}%`,
                    }}
                  />
                </div>

                <span
                  style={
                    estilos.rotuloGrafico
                  }
                >
                  {ponto.rotulo}
                </span>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}

/* =========================================================
   FORMULÁRIO
========================================================= */

const converterValorCartao = (valor: string) => {
  const texto = valor.replace("R$", "").replace(/s/g, "");
  const normalizado = texto.includes(",")
    ? texto.replace(/./g, "").replace(",", ".")
    : texto;
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : 0;
};

const moedaCartao = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
function FormularioLancamento({
  tipo,

  formulario,

  setFormulario,

  salvar,

  editando,

  classificacaoEdicao = "empresarial",

  setClassificacaoEdicao,

  podeReclassificar = false,

  cancelarEdicao,

  configuracoes,
}: {
  tipo:
    | "Entrada"
    | "Saída";

  formulario:
    FormularioLancamento;

  setFormulario: Dispatch<
    SetStateAction<FormularioLancamento>
  >;

  salvar: () => void;

  editando: boolean;

  classificacaoEdicao?: "empresarial" | "pessoal";

  setClassificacaoEdicao?: Dispatch<
    SetStateAction<"empresarial" | "pessoal">
  >;

  podeReclassificar?: boolean;

  cancelarEdicao:
    () => void;

  configuracoes:
    ConfiguracoesFinanceiras;
}) {
  return (
    <section
      style={
        estilos.caixa
      }
    >
      <h2>
        {editando
          ? `Editar ${tipo}`
          : `Nova ${tipo}`}
      </h2>

      <div
        style={
          estilos.formGrid
        }
      >
        <label
          style={
            estilos.campoGrupo
          }
        >
          <strong>
            Data
          </strong>

          <input
            type="date"

            value={
              formulario.data
            }

            onChange={(
              evento
            ) =>
              setFormulario(
                (atual) => ({
                  ...atual,

                  data:
                    evento.target
                      .value,
                })
              )
            }

            style={
              estilos.input
            }
          />
        </label>

        <Campo
          label="Descrição"

          value={
            formulario.descricao
          }

          onChange={(valor) =>
            setFormulario(
              (atual) => ({
                ...atual,

                descricao:
                  valor,
              })
            )
          }
        />

        <Campo
          label="Valor"

          value={
            formulario.valor
          }

          placeholder="Ex.: 350,00"

          onChange={(valor) =>
            setFormulario(
              (atual) => ({
                ...atual,

                valor,
              })
            )
          }
        />

        <CampoSelect
          label={
            tipo ===
            "Entrada"
              ? "Tipo de Entrada"
              : "Tipo de Saída"
          }

          value={
            tipo ===
            "Entrada"
              ? formulario.tipoEntrada
              : formulario.tipoSaida
          }

          opcoes={
            tipo ===
            "Entrada"
              ? configuracoes.tiposEntrada
              : configuracoes.tiposSaida
          }

          onChange={(valor) =>
            setFormulario(
              (atual) =>
                tipo ===
                "Entrada"
                  ? {
                      ...atual,

                      tipoEntrada:
                        valor,
                    }
                  : {
                      ...atual,

                      tipoSaida:
                        valor,
                    }
            )
          }
        />

        <CampoSelect
          label="Forma de pagamento / Conta"
          value={formulario.formaPagamento}
          opcoes={Array.from(new Set([
            "Dinheiro",
            "Cartão de crédito à vista",
            "Cartão de débito",
            "Cartão parcelado",
            ...configuracoes.bancos,
          ]))}
          onChange={(valor) =>
            setFormulario((atual) => ({
              ...atual,
              formaPagamento: valor,
              parcelasCartao: valor === "Cartão parcelado" ? Math.max(2, atual.parcelasCartao) : 2,
            }))
          }
        />

        {formulario.formaPagamento === "Cartão parcelado" && (
          <CampoSelect
            label="Quantidade de parcelas"
            value={String(formulario.parcelasCartao)}
            opcoes={Array.from({ length: 11 }, (_, indice) => String(indice + 2))}
            onChange={(valor) =>
              setFormulario((atual) => ({
                ...atual,
                parcelasCartao: Number(valor),
              }))
            }
          />
        )}

        {(formulario.formaPagamento === "Cartão de crédito à vista" ||
          formulario.formaPagamento === "Cartão de débito" ||
          formulario.formaPagamento === "Cartão parcelado") && (
          <div style={estilos.competenciaInfo}>
            {(() => {
              const calculo = calcularTaxaCartao(
                converterValorCartao(formulario.valor),
                formulario.formaPagamento,
                formulario.parcelasCartao
              );
              return "Taxa automática: " + moedaCartao(calculo.taxa) +
                " • Valor líquido: " + moedaCartao(calculo.liquido);
            })()}
          </div>
        )}

        <CampoSelect
          label="Unidade"

          value={
            formulario.unidade
          }

          opcoes={
            configuracoes.unidades
          }

          onChange={(valor) =>
            setFormulario(
              (atual) => ({
                ...atual,

                unidade:
                  valor,
              })
            )
          }
        />

        {tipo === "Saída" && editando && podeReclassificar && setClassificacaoEdicao && (
          <CampoSelect
            label="Classificação financeira"
            value={classificacaoEdicao === "pessoal" ? "Pessoal" : "Empresarial"}
            opcoes={["Empresarial", "Pessoal"]}
            onChange={(valor) =>
              setClassificacaoEdicao(valor === "Pessoal" ? "pessoal" : "empresarial")
            }
          />
        )}
      </div>

      <div
        style={
          estilos.competenciaInfo
        }
      >
        <strong>
          Competência:
        </strong>{" "}

        {competenciaDaData(
          formulario.data
        )}
      </div>

      <div
        style={
          estilos.botoes
        }
      >
        <button
          onClick={
            salvar
          }

          style={
            tipo ===
            "Entrada"
              ? estilos.botaoConfirmar
              : estilos.botaoVermelho
          }
        >
          {editando
            ? "Salvar alterações"
            : tipo ===
                "Entrada"
              ? "Salvar entrada"
              : "Salvar saída"}
        </button>

        {editando && (
          <button
            onClick={
              cancelarEdicao
            }

            style={
              estilos.botaoSecundario
            }
          >
            Cancelar edição
          </button>
        )}
      </div>
    </section>
  );
}

/* =========================================================
   CAMPOS
========================================================= */

function Campo({
  label,

  value,

  onChange,

  placeholder = "",
}: {
  label: string;

  value: string;

  onChange: (
    valor: string
  ) => void;

  placeholder?: string;
}) {
  return (
    <label
      style={
        estilos.campoGrupo
      }
    >
      <strong>
        {label}
      </strong>

      <input
        value={value}

        placeholder={
          placeholder
        }

        onChange={(
          evento
        ) =>
          onChange(
            evento.target.value
          )
        }

        style={
          estilos.input
        }
      />
    </label>
  );
}

function CampoSelect({
  label,

  value,

  opcoes,

  onChange,
}: {
  label: string;

  value: string;

  opcoes: string[];

  onChange: (
    valor: string
  ) => void;
}) {
  const opcoesComValorAtual =
    value &&
    !opcoes.includes(value)
      ? [
          value,

          ...opcoes,
        ]
      : opcoes;

  return (
    <label
      style={
        estilos.campoGrupo
      }
    >
      <strong>
        {label}
      </strong>

      <select
        value={value}

        onChange={(
          evento
        ) =>
          onChange(
            evento.target.value
          )
        }

        style={
          estilos.input
        }
      >
        <option value="">
          Selecione...
        </option>

        {opcoesComValorAtual.map(
          (opcao) => (
            <option
              key={opcao}

              value={opcao}
            >
              {opcao}
            </option>
          )
        )}
      </select>
    </label>
  );
}

/* =========================================================
   FILTROS
========================================================= */

function Filtros({
  busca,

  setBusca,

  filtroTipo,

  setFiltroTipo,
}: {
  busca: string;

  setBusca: (
    valor: string
  ) => void;

  filtroTipo: string;

  setFiltroTipo: (
    valor: string
  ) => void;
}) {
  return (
    <div
      style={
        estilos.filtros
      }
    >
      <input
        value={busca}

        placeholder="Buscar por descrição..."

        onChange={(
          evento
        ) =>
          setBusca(
            evento.target.value
          )
        }

        style={
          estilos.input
        }
      />

      <select
        value={
          filtroTipo
        }

        onChange={(
          evento
        ) =>
          setFiltroTipo(
            evento.target.value
          )
        }

        style={
          estilos.input
        }
      >
        <option>
          Todos
        </option>

        <option>
          Entradas
        </option>

        <option>
          Saídas
        </option>
      </select>
    </div>
  );
}

function FiltrosFinanceiros({
  busca, setBusca, dataInicial, setDataInicial, dataFinal, setDataFinal,
  unidade, setUnidade, pagamento, setPagamento, unidades, pagamentos,
}: {
  busca: string; setBusca: (valor: string) => void;
  dataInicial: string; setDataInicial: (valor: string) => void;
  dataFinal: string; setDataFinal: (valor: string) => void;
  unidade: string; setUnidade: (valor: string) => void;
  pagamento: string; setPagamento: (valor: string) => void;
  unidades: string[]; pagamentos: string[];
}) {
  const limpar = () => {
    setBusca("");
    setDataInicial("");
    setDataFinal("");
    setUnidade("Todas");
    setPagamento("Todos");
  };

  return (
    <div style={estilos.filtrosFinanceiros}>
      <label style={estilos.campoGrupo}>
        <strong>Buscar</strong>
        <input
          value={busca}
          placeholder="Descrição, tipo, conta ou unidade..."
          onChange={(evento) => setBusca(evento.target.value)}
          style={estilos.input}
        />
      </label>
      <label style={estilos.campoGrupo}>
        <strong>Data inicial</strong>
        <input type="date" value={dataInicial} onChange={(evento) => setDataInicial(evento.target.value)} style={estilos.input} />
      </label>
      <label style={estilos.campoGrupo}>
        <strong>Data final</strong>
        <input type="date" value={dataFinal} onChange={(evento) => setDataFinal(evento.target.value)} style={estilos.input} />
      </label>
      <label style={estilos.campoGrupo}>
        <strong>Unidade</strong>
        <select value={unidade} onChange={(evento) => setUnidade(evento.target.value)} style={estilos.input}>
          <option value="Todas">Todas</option>
          {unidades.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label style={estilos.campoGrupo}>
        <strong>Forma de pagamento / Conta</strong>
        <select value={pagamento} onChange={(evento) => setPagamento(evento.target.value)} style={estilos.input}>
          <option value="Todos">Todos</option>
          {pagamentos.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <button type="button" onClick={limpar} style={estilos.botaoSecundario}>Limpar filtros</button>
    </div>
  );
}

/* =========================================================
   CABEÇALHO
========================================================= */

function Cabecalho({
  titulo,

  subtitulo,
}: {
  titulo: string;

  subtitulo: string;
}) {
  return (
    <header
      style={
        estilos.cabecalho
      }
    >
      <div>
        <h1
          style={{
            margin: 0,

            fontSize: 32,
          }}
        >
          {titulo}
        </h1>

        <p
          style={
            estilos.textoCinza
          }
        >
          {subtitulo}
        </p>
      </div>

      <div
        style={
          estilos.usuario
        }
      >
        CEDEP Cursos
      </div>
    </header>
  );
}

/* =========================================================
   CARDS
========================================================= */

function Card({
  titulo,

  valor,

  corValor,
}: {
  titulo: string;

  valor: string;

  corValor?: string;
}) {
  return (
    <div
      style={
        estilos.card
      }
    >
      <span
        style={
          estilos.textoCinza
        }
      >
        {titulo}
      </span>

      <strong
        style={{
          fontSize: 28,
          color: corValor,
        }}
      >
        {valor}
      </strong>
    </div>
  );
}

function MiniCard({
  titulo,

  valor,
}: {
  titulo: string;

  valor: string;
}) {
  return (
    <div
      style={
        estilos.miniCard
      }
    >
      <span>
        {titulo}
      </span>

      <strong>
        {valor}
      </strong>
    </div>
  );
}

function Resumo({
  nome,

  valor,
}: {
  nome: string;

  valor: string;
}) {
  return (
    <div
      style={
        estilos.resumo
      }
    >
      <span>
        {nome}
      </span>

      <strong
        style={{
          marginLeft: 14,
          textAlign: "right",
          overflowWrap:
            "anywhere",
        }}
      >
        {valor}
      </strong>
    </div>
  );
}

function ResumoBancoLinha({
  nome,

  valor,
}: {
  nome: string;

  valor: string;
}) {
  return (
    <div
      style={
        estilos.resumoBancoLinha
      }
    >
      <span>
        {nome}
      </span>

      <strong>
        {valor}
      </strong>
    </div>
  );
}

/* =========================================================
   TABELA
========================================================= */

function Tabela({
  lancamentos,

  editarLancamento,

  excluirLancamento,

  estornarLancamento,

  reclassificarParaPessoal,

  paginar = false,

  ocultarValores = false,

  rotuloData = "Data",
}: {
  lancamentos:
    Lancamento[];

  editarLancamento?: (
    lancamento:
      Lancamento
  ) => void;

  excluirLancamento?: (
    lancamento:
      Lancamento
  ) => void;

  estornarLancamento?: (lancamento: Lancamento) => void;

  reclassificarParaPessoal?: (lancamento: Lancamento) => void;

  paginar?: boolean;

  ocultarValores?: boolean;

  rotuloData?: string;
}) {
  const [paginaTabela, setPaginaTabela] =
    useState(1);
  const porPagina = 15;
  const totalPaginas = Math.max(
    1,
    Math.ceil(
      lancamentos.length / porPagina
    )
  );
  const paginaValida = Math.min(
    paginaTabela,
    totalPaginas
  );
  const itensTabela = paginar
    ? lancamentos.slice(
        (paginaValida - 1) * porPagina,
        paginaValida * porPagina
      )
    : lancamentos;

  useEffect(() => {
    setPaginaTabela(1);
  }, [lancamentos.length, paginar]);
  const moedaTabela = (
    valor: number
  ) =>
    valor.toLocaleString(
      "pt-BR",
      {
        style: "currency",

        currency: "BRL",
      }
    );

  const formatarData = (
    data: string
  ) => {
    if (!data) {
      return "";
    }

    const [
      ano,

      mes,

      dia,
    ] = data.split("-");

    if (
      !ano ||
      !mes ||
      !dia
    ) {
      return data;
    }

    return `${dia}/${mes}/${ano}`;
  };

  return (
    <>
    <div
      className="tabela-scroll"
      style={
        estilos.tabelaContainer
      }
    >
      <table
        style={
          estilos.tabela
        }
      >
        <thead>
          <tr>
            <th
              style={
                estilos.th
              }
            >
              {rotuloData}
            </th>

            <th
              style={
                estilos.th
              }
            >
              Competência
            </th>

            <th
              style={
                estilos.th
              }
            >
              Descrição
            </th>

            <th
              style={
                estilos.th
              }
            >
              Tipo Entrada
            </th>

            <th
              style={
                estilos.th
              }
            >
              Tipo Saída
            </th>

            <th
              style={
                estilos.th
              }
            >
              Banco
            </th>

            <th
              style={
                estilos.th
              }
            >
              Entrada
            </th>

            <th
              style={
                estilos.th
              }
            >
              Saída
            </th>

            <th
              style={
                estilos.th
              }
            >
              Unidade
            </th>

            {(editarLancamento ||
              excluirLancamento) && (
              <th
                style={
                  estilos.th
                }
              >
                Ações
              </th>
            )}
          </tr>
        </thead>

        <tbody>
          {itensTabela.map(
            (item) => (
              <tr
                key={
                  item.id
                }
              >
                <td
                  style={
                    estilos.td
                  }
                >
                  {item.data
                    ? formatarData(
                        item.data
                      )
                    : item.dia}
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.competencia
                  }
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.descricao
                  }
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.tipoEntrada
                  }
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.tipoSaida
                  }
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.formaPagamento
                  }
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {item.entrada >
                  0
                    ? ocultarValores
                      ? "••••••"
                      : moedaTabela(
                          item.entrada
                        )
                    : ""}
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {item.saida > 0
                    ? ocultarValores
                      ? "••••••"
                      : moedaTabela(
                          item.saida
                        )
                    : ""}
                </td>

                <td
                  style={
                    estilos.td
                  }
                >
                  {
                    item.unidade
                  }
                </td>

                {(editarLancamento ||
                  excluirLancamento ||
                  reclassificarParaPessoal) && (
                  <td
                    style={
                      estilos.td
                    }
                  >
                    <div
                      style={{
                        display:
                          "flex",

                        gap: 7,
                      }}
                    >
                      {reclassificarParaPessoal &&
                        item.saida > 0 &&
                        !item.estornoDeId &&
                        !item.estornadoEm && (
                        <button
                          onClick={() => reclassificarParaPessoal(item)}
                          style={estilos.botaoEditar}
                        >
                          Tornar pessoal
                        </button>
                      )}

                      {editarLancamento && (
                        <button
                          onClick={() =>
                            editarLancamento(
                              item
                            )
                          }

                          style={
                            estilos.botaoEditar
                          }
                        >
                          Editar
                        </button>
                      )}


                      {estornarLancamento && !item.estornoDeId && !item.estornadoEm && (
                        <button
                          onClick={() => estornarLancamento(item)}
                          style={estilos.botaoExcluir}
                        >
                          Estornar
                        </button>
                      )}                      {excluirLancamento && (
                        <button
                          onClick={() =>
                            excluirLancamento(
                              item
                            )
                          }

                          style={
                            estilos.botaoExcluir
                          }
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
    {paginar && totalPaginas > 1 && (
      <div style={estilos.paginacao}>
        <button
          style={estilos.botaoSecundario}
          disabled={paginaValida === 1}
          onClick={() =>
            setPaginaTabela((atual) =>
              Math.max(1, atual - 1)
            )
          }
        >
          Anterior
        </button>
        <strong>
          Página {paginaValida} de{" "}
          {totalPaginas}
        </strong>
        <button
          style={estilos.botaoSecundario}
          disabled={
            paginaValida === totalPaginas
          }
          onClick={() =>
            setPaginaTabela((atual) =>
              Math.min(
                totalPaginas,
                atual + 1
              )
            )
          }
        >
          Próxima
        </button>
      </div>
    )}
    </>
  );
}

/* =========================================================
   ESTILOS
========================================================= */

const estilos: Record<
  string,
  CSSProperties
> = {
  app: {
    minHeight: "100vh",

    display: "flex",

    width: "100%",

    maxWidth: "100vw",

    overflowX: "hidden",

    background: "#f4f6f8",

    color: "#0d1b30",

    fontFamily:
      "Arial, Helvetica, sans-serif",
  },

  sidebar: {
    width: 300,

    minHeight: "100vh",

    background: "#101a2d",

    color: "white",

    padding: "28px 24px",

    boxSizing: "border-box",

    flexShrink: 0,
  },

  subtituloMenu: {
    color: "#b9c4d5",
  },

  logoSidebar: {
    display: "block",

    width: "100%",

    maxWidth: 210,

    height: "auto",

    objectFit: "contain",
  },

  botaoMenu: {
    display: "block",

    width: "100%",

    padding: "15px 18px",

    marginBottom: 7,

    border: "none",

    borderRadius: 11,

    color: "white",

    fontSize: 16,

    textAlign: "left",

    cursor: "pointer",
  },

  usuarioSidebar: {
    marginTop: 28,

    paddingTop: 20,

    borderTop:
      "1px solid rgba(255,255,255,.16)",

    display: "flex",

    flexDirection: "column",

    gap: 7,

    color: "white",
  },

  botaoSair: {
    marginTop: 8,

    width: "100%",

    padding: "11px 14px",

    border:
      "1px solid rgba(255,255,255,.35)",

    borderRadius: 9,

    background:
      "transparent",

    color: "white",

    cursor: "pointer",
  },

  conteudo: {
    flex: 1,

    minWidth: 0,

    width: "100%",

    padding: 38,

    overflowX: "auto",

    boxSizing: "border-box",
  },

  cabecalho: {
    display: "flex",

    justifyContent:
      "space-between",

    alignItems: "center",

    marginBottom: 30,
  },

  usuario: {
    background: "white",

    padding: "18px 26px",

    borderRadius: 14,

    boxShadow:
      "0 6px 20px rgba(0,0,0,.08)",
  },

  textoCinza: {
    color: "#657084",

    lineHeight: 1.6,
  },

  dashboardToolbar: {
    display: "flex",

    justifyContent:
      "space-between",

    alignItems: "center",

    gap: 24,

    flexWrap: "wrap",

    background: "white",

    padding: "18px 22px",

    marginBottom: 22,

    borderRadius: 17,

    boxShadow:
      "0 6px 18px rgba(0,0,0,.06)",
  },

  marcaDashboard: {
    display: "flex",

    alignItems: "center",

    gap: 18,

    minWidth: 280,
  },

  logoDashboard: {
    width: 112,

    height: 58,

    objectFit: "contain",
  },

  campoPeriodo: {
    display: "flex",

    flexDirection: "column",

    gap: 7,

    minWidth: 220,
  },

  controlesDashboard: {
    display: "flex",

    alignItems: "flex-end",

    gap: 12,

    flexWrap: "wrap",
  },

  botaoPrivacidade: {
    minHeight: 45,

    display: "inline-flex",

    alignItems: "center",

    justifyContent:
      "center",

    gap: 8,

    padding: "11px 15px",

    border:
      "1px solid #cbd5e1",

    borderRadius: 10,

    background: "#101a2d",

    color: "white",

    cursor: "pointer",

    fontWeight: 700,
  },

  cards: {
    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit,minmax(220px,1fr))",

    gap: 22,
  },

  card: {
    background: "white",

    padding: 25,

    borderRadius: 17,

    display: "flex",

    flexDirection: "column",

    gap: 15,

    textAlign: "center",

    boxShadow:
      "0 6px 18px rgba(0,0,0,.06)",
  },

  gradeDashboard: {
    marginTop: 35,

    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit,minmax(min(100%,320px),1fr))",

    gap: 22,
  },

  caixa: {
    background: "white",

    minWidth: 0,

    padding: 28,

    borderRadius: 17,

    boxShadow:
      "0 6px 18px rgba(0,0,0,.06)",
  },

  areaGrafico: {
    minHeight: 260,

    border:
      "2px dashed #d9dfe8",

    borderRadius: 13,

    display: "flex",

    justifyContent:
      "center",

    alignItems: "center",

    color: "#929db0",
  },

  legendaGrafico: {
    display: "flex",

    gap: 20,

    justifyContent:
      "flex-end",

    marginBottom: 12,

    color: "#657084",

    fontSize: 14,
  },

  marcadorLegenda: {
    display: "inline-block",

    width: 10,

    height: 10,

    borderRadius: 3,

    marginRight: 7,
  },

  graficoScroll: {
    width: "100%",

    maxWidth: "100%",

    overflowX: "auto",

    paddingBottom: 5,
  },

  graficoBarras: {
    height: 255,

    display: "flex",

    alignItems:
      "stretch",

    gap: 10,

    padding:
      "16px 12px 0",

    borderLeft:
      "1px solid #d9dfe8",

    borderBottom:
      "1px solid #d9dfe8",

    background:
      "repeating-linear-gradient(to top, transparent 0, transparent 49px, #eef1f5 50px)",
  },

  grupoBarra: {
    flex: 1,

    minWidth: 44,

    display: "flex",

    flexDirection: "column",

    alignItems: "center",
  },

  barras: {
    width: "100%",

    flex: 1,

    display: "flex",

    alignItems:
      "flex-end",

    justifyContent:
      "center",

    gap: 4,
  },

  barraEntrada: {
    width: "38%",

    maxWidth: 18,

    minHeight: 0,

    background: "#15803d",

    borderRadius:
      "5px 5px 0 0",

    transition:
      "height .2s ease",
  },

  barraSaida: {
    width: "38%",

    maxWidth: 18,

    minHeight: 0,

    background: "#ed232b",

    borderRadius:
      "5px 5px 0 0",

    transition:
      "height .2s ease",
  },

  rotuloGrafico: {
    minHeight: 34,

    paddingTop: 8,

    color: "#657084",

    fontSize: 11,

    textAlign: "center",

    whiteSpace: "nowrap",
  },

  resumo: {
    display: "flex",

    justifyContent:
      "space-between",

    alignItems: "center",

    gap: 12,

    minWidth: 0,

    padding: "18px 0",

    borderBottom:
      "1px solid #e6e9ee",
  },

  caixaLancamentos: {
    background: "white",

    marginTop: 22,

    padding: 28,

    borderRadius: 17,

    boxShadow:
      "0 6px 18px rgba(0,0,0,.06)",
  },

  vazio: {
    color: "#8c96a8",

    padding: 35,

    textAlign: "center",
  },

  botoes: {
    display: "flex",

    gap: 12,

    flexWrap: "wrap",

    marginTop: 25,
  },

  botaoVermelho: {
    background: "#ed232b",

    color: "white",

    padding: "14px 22px",

    border: "none",

    borderRadius: 10,

    cursor: "pointer",
  },

  botaoConfirmar: {
    background: "#15803d",

    color: "white",

    padding: "14px 22px",

    border: "none",

    borderRadius: 10,

    cursor: "pointer",
  },

  botaoSecundario: {
    background: "white",

    padding: "14px 22px",

    border:
      "1px solid #ccd3dd",

    borderRadius: 10,

    cursor: "pointer",
  },

  botaoEditar: {
    background: "#2563eb",

    color: "white",

    border: "none",

    borderRadius: 7,

    padding: "8px 11px",

    cursor: "pointer",
  },

  botaoExcluir: {
    background: "#b91c1c",

    color: "white",

    border: "none",

    borderRadius: 7,

    padding: "8px 11px",

    cursor: "pointer",
  },

  botaoVer: {
    width: "100%",

    marginTop: 18,

    background: "#101a2d",

    color: "white",

    border: "none",

    borderRadius: 9,

    padding: 12,

    cursor: "pointer",
  },

  status: {
    marginTop: 25,

    background: "#f4f6f8",

    padding: 18,

    borderRadius: 10,
  },

  cardsImportacao: {
    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit,minmax(180px,1fr))",

    gap: 15,

    marginTop: 25,
  },

  miniCard: {
    border:
      "1px solid #e1e5eb",

    borderRadius: 12,

    padding: 18,

    display: "flex",

    flexDirection: "column",

    gap: 10,
  },

  importacaoSalva: {
    display: "flex",

    justifyContent:
      "space-between",

    padding: "15px 0",

    borderBottom:
      "1px solid #e7eaee",
  },

  formGrid: {
    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit,minmax(220px,1fr))",

    gap: 18,

    marginTop: 20,
  },

  campoGrupo: {
    display: "flex",

    flexDirection: "column",

    gap: 7,
  },

  input: {
    padding: "13px 14px",

    border:
      "1px solid #ccd3dd",

    borderRadius: 9,

    fontSize: 15,

    width: "100%",

    boxSizing: "border-box",
  },

  competenciaInfo: {
    marginTop: 18,

    background: "#eef2f7",

    padding: 12,

    borderRadius: 9,

    display: "inline-block",
  },

  filtros: {
    display: "grid",

    gridTemplateColumns:
      "2fr 1fr",

    gap: 12,

    marginBottom: 20,
  },

  filtrosBancos: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))",
    gap: 16,
    marginTop: 18,
  },

  cardsBancos: {
    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit,minmax(260px,1fr))",

    gap: 20,
  },

  cardBanco: {
    background: "white",

    padding: 24,

    borderRadius: 17,

    boxShadow:
      "0 6px 18px rgba(0,0,0,.06)",
  },

  iconeBanco: {
    fontSize: 30,
  },

  resumoBancoLinha: {
    display: "flex",

    justifyContent:
      "space-between",

    padding: "12px 0",

    borderBottom:
      "1px solid #edf0f3",
  },

  saldoBanco: {
    display: "flex",

    justifyContent:
      "space-between",

    paddingTop: 17,
  },

  topoBanco: {
    display: "flex",

    justifyContent:
      "space-between",

    alignItems: "center",
  },

  tabelaContainer: {
    overflowX: "scroll",

    marginTop: 20,

    paddingBottom: 4,
  },
  tabela: {
    width: "100%",

    minWidth: 1250,

    borderCollapse:
      "collapse",
  },

  th: {
    background: "#101a2d",

    color: "white",

    padding: 12,

    textAlign: "left",
  },

  td: {
    padding: 12,

    borderBottom:
      "1px solid #e8ebef",

    whiteSpace: "nowrap",
  },

  paginacao: {
    display: "flex",
    justifyContent:
      "space-between",
    alignItems: "center",
    gap: 16,
    flexWrap: "wrap",
    marginTop: 18,
    paddingTop: 18,
    borderTop:
      "1px solid #e2e8f0",
  },

  resumoPaginacao: {
    color: "#475569",
    fontWeight: 600,
  },

  itensPorPagina: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    color: "#334155",
    fontWeight: 600,
  },

  selectPaginacao: {
    padding: "8px 10px",
    color: "#0f172a",
    background: "white",
    border:
      "1px solid #94a3b8",
    borderRadius: 8,
  },

  botoesPaginacao: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },

  botaoPagina: {
    padding: "9px 14px",
    color: "white",
    background: "#101a2d",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontWeight: 700,
  },

  filtrosFinanceiros: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
    gap: 12,
    alignItems: "end",
    margin: "18px 0",
  },

  resumoFiltrosFinanceiros: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 260px))",
    gap: 14,
    marginBottom: 20,
  },
};

export default App;
