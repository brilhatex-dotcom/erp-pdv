using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

/*
 * A ponte entre o Agente e a fila de impressão do Windows (ADR-0037).
 *
 *   erp-impressora.exe listar            uma impressora por linha: C|D <tab> nome
 *   erp-impressora.exe imprimir "NOME"   os bytes do cupom chegam pela entrada
 *
 * Sai com 0 quando deu certo; com 1 e o motivo na saída de erro quando não.
 *
 * Compilado pelo .NET Framework que já vem no Windows 10 e no 11: a loja não
 * instala nada, e o Agente continua sem biblioteca nativa. Por isso a linguagem
 * para no C# 5, que é o do compilador de lá.
 */
internal static class Impressora
{
    private const int LOCAIS_E_CONECTADAS = 0x2 | 0x4;
    private const uint TRABALHANDO_OFFLINE = 0x400;
    private const uint SITUACAO_OFFLINE = 0x80;
    private const uint DRIVER_XPS = 0x2;
    // Erro, desligada, sem papel, bloqueado e à espera de alguém.
    private const uint CUPOM_PRESO = 0x2 | 0x20 | 0x40 | 0x200 | 0x400;

    // Não são de papel: perguntam onde salvar numa janela que o serviço não
    // tem, e o cupom ficaria preso na fila para sempre.
    private static readonly string[] PORTAS_DE_ARQUIVO =
        { "PORTPROMPT:", "FILE:", "NUL:", "SHRFAX:", "XPSPORT:" };

    private static int Main(string[] argumentos)
    {
        try
        {
            if (argumentos.Length == 1 && argumentos[0] == "listar") { Listar(); return 0; }
            if (argumentos.Length == 2 && argumentos[0] == "imprimir")
            {
                Imprimir(argumentos[1], LerEntrada());
                return 0;
            }

            throw new ArgumentException("uso: listar | imprimir NOME");
        }
        catch (Exception causa)
        {
            Escrever(Console.OpenStandardError(), causa.Message);
            return 1;
        }
    }

    private static void Listar()
    {
        var linhas = new StringBuilder();

        foreach (var impressora in Todas())
        {
            var porta = (impressora.Porta ?? "").ToUpperInvariant();
            if (Array.IndexOf(PORTAS_DE_ARQUIVO, porta) >= 0) continue;

            linhas.Append(Desconectada(impressora) ? "D\t" : "C\t")
                .Append(impressora.Nome).Append('\n');
        }

        Escrever(Console.OpenStandardOutput(), linhas.ToString());
    }

    private static void Imprimir(string nome, byte[] cupom)
    {
        IntPtr fila;
        if (!OpenPrinter(nome, out fila, IntPtr.Zero)) throw Falha("não foi encontrada");

        try
        {
            // A fila aceita o cupom com o cabo solto e o imprime horas depois,
            // todos de uma vez. Melhor avisar agora, com o cliente na frente.
            if (Desconectada(Situacao(fila))) throw new Exception("está desligada ou com o cabo solto");

            // Sem papel ou de tampa aberta, o primeiro fica preso. Os seguintes
            // sairiam todos juntos depois, cada um abrindo a gaveta.
            if (TemCupomPreso(fila)) throw new Exception("parou com um cupom preso na fila");

            var documento = new Documento { Nome = "Cupom", Tipo = TipoDeDados(fila) };
            if (StartDocPrinter(fila, 1, documento) == 0) throw Falha("recusou o documento");

            try
            {
                if (!StartPagePrinter(fila)) throw Falha("recusou a página");

                int escritos;
                if (!WritePrinter(fila, cupom, cupom.Length, out escritos) || escritos != cupom.Length)
                {
                    throw Falha("não recebeu o cupom inteiro");
                }

                EndPagePrinter(fila);
            }
            finally
            {
                EndDocPrinter(fila);
            }
        }
        finally
        {
            ClosePrinter(fila);
        }
    }

    /*
     * O driver moderno (v4) passa tudo por um filtro de XPS e engole o que chega
     * como RAW: o trabalho some da fila sem sair papel nem erro. Para ele, "bytes
     * crus" se chama XPS_PASS (Microsoft, KB 2779300).
     */
    private static string TipoDeDados(IntPtr fila)
    {
        int tamanho;
        GetPrinterDriver(fila, null, 8, IntPtr.Zero, 0, out tamanho);
        if (tamanho == 0) return "RAW";

        var memoria = Marshal.AllocHGlobal(tamanho);
        try
        {
            if (!GetPrinterDriver(fila, null, 8, memoria, tamanho, out tamanho)) return "RAW";
            var driver = (Driver)Marshal.PtrToStructure(memoria, typeof(Driver));
            return (driver.Atributos & DRIVER_XPS) != 0 ? "XPS_PASS" : "RAW";
        }
        finally
        {
            Marshal.FreeHGlobal(memoria);
        }
    }

    private static bool TemCupomPreso(IntPtr fila)
    {
        int tamanho, quantos;
        EnumJobs(fila, 0, 100, 1, IntPtr.Zero, 0, out tamanho, out quantos);
        if (tamanho == 0) return false;

        var memoria = Marshal.AllocHGlobal(tamanho);
        try
        {
            // Terminou entre uma chamada e a outra: não está preso.
            if (!EnumJobs(fila, 0, 100, 1, memoria, tamanho, out tamanho, out quantos)) return false;

            for (var i = 0; i < quantos; i++)
            {
                var onde = new IntPtr(memoria.ToInt64() + (long)i * Marshal.SizeOf(typeof(Trabalho)));
                var trabalho = (Trabalho)Marshal.PtrToStructure(onde, typeof(Trabalho));
                if ((trabalho.Situacao & CUPOM_PRESO) != 0) return true;
            }

            return false;
        }
        finally
        {
            Marshal.FreeHGlobal(memoria);
        }
    }

    private static bool Desconectada(Informacao impressora)
    {
        return (impressora.Atributos & TRABALHANDO_OFFLINE) != 0
            || (impressora.Situacao & SITUACAO_OFFLINE) != 0;
    }

    private static Informacao Situacao(IntPtr fila)
    {
        int tamanho;
        GetPrinter(fila, 2, IntPtr.Zero, 0, out tamanho);

        var memoria = Marshal.AllocHGlobal(tamanho);
        try
        {
            if (!GetPrinter(fila, 2, memoria, tamanho, out tamanho)) throw Falha("não respondeu");
            return (Informacao)Marshal.PtrToStructure(memoria, typeof(Informacao));
        }
        finally
        {
            Marshal.FreeHGlobal(memoria);
        }
    }

    private static List<Informacao> Todas()
    {
        var lista = new List<Informacao>();
        int tamanho, quantas;
        EnumPrinters(LOCAIS_E_CONECTADAS, null, 2, IntPtr.Zero, 0, out tamanho, out quantas);
        if (tamanho == 0) return lista;

        var memoria = Marshal.AllocHGlobal(tamanho);
        try
        {
            if (!EnumPrinters(LOCAIS_E_CONECTADAS, null, 2, memoria, tamanho, out tamanho, out quantas))
            {
                throw Falha("a lista não veio");
            }

            for (var i = 0; i < quantas; i++)
            {
                var onde = new IntPtr(memoria.ToInt64() + (long)i * Marshal.SizeOf(typeof(Informacao)));
                lista.Add((Informacao)Marshal.PtrToStructure(onde, typeof(Informacao)));
            }

            return lista;
        }
        finally
        {
            Marshal.FreeHGlobal(memoria);
        }
    }

    private static byte[] LerEntrada()
    {
        using (var entrada = Console.OpenStandardInput())
        using (var memoria = new MemoryStream())
        {
            entrada.CopyTo(memoria);
            return memoria.ToArray();
        }
    }

    // Direto em UTF-8: o `Console` do Windows usaria a página de código da
    // máquina, e "Balcão" chegaria trocado ao Agente.
    private static void Escrever(Stream saida, string texto)
    {
        var bytes = new UTF8Encoding(false).GetBytes(texto);
        saida.Write(bytes, 0, bytes.Length);
        saida.Flush();
    }

    private static Exception Falha(string oQue)
    {
        return new Exception(oQue + " (" + new Win32Exception(Marshal.GetLastWin32Error()).Message + ")");
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private sealed class Documento
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string Nome;
        [MarshalAs(UnmanagedType.LPWStr)] public string Arquivo;
        [MarshalAs(UnmanagedType.LPWStr)] public string Tipo;
    }

    // PRINTER_INFO_2W.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Informacao
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string Servidor;
        [MarshalAs(UnmanagedType.LPWStr)] public string Nome;
        [MarshalAs(UnmanagedType.LPWStr)] public string Compartilhamento;
        [MarshalAs(UnmanagedType.LPWStr)] public string Porta;
        [MarshalAs(UnmanagedType.LPWStr)] public string NomeDoDriver;
        [MarshalAs(UnmanagedType.LPWStr)] public string Comentario;
        [MarshalAs(UnmanagedType.LPWStr)] public string Local;
        public IntPtr Modo;
        [MarshalAs(UnmanagedType.LPWStr)] public string Separador;
        [MarshalAs(UnmanagedType.LPWStr)] public string Processador;
        [MarshalAs(UnmanagedType.LPWStr)] public string Tipo;
        [MarshalAs(UnmanagedType.LPWStr)] public string Parametros;
        public IntPtr Seguranca;
        public uint Atributos;
        public uint Prioridade;
        public uint PrioridadePadrao;
        public uint Inicio;
        public uint Fim;
        public uint Situacao;
        public uint Trabalhos;
        public uint PaginasPorMinuto;
    }

    // JOB_INFO_1W; o SYSTEMTIME do fim ocupa os quatro últimos campos.
    [StructLayout(LayoutKind.Sequential)]
    private struct Trabalho
    {
        public uint Id;
        public IntPtr Impressora;
        public IntPtr Maquina;
        public IntPtr Usuario;
        public IntPtr Documento;
        public IntPtr Tipo;
        public IntPtr Descricao;
        public uint Situacao;
        public uint Prioridade;
        public uint Posicao;
        public uint TotalDePaginas;
        public uint PaginasImpressas;
        public uint AnoEMes;
        public uint DiaDaSemanaEDia;
        public uint HoraEMinuto;
        public uint SegundoEMilesimos;
    }

    // DRIVER_INFO_8W, até o campo que interessa.
    [StructLayout(LayoutKind.Sequential)]
    private struct Driver
    {
        public uint Versao;
        public IntPtr Nome;
        public IntPtr Ambiente;
        public IntPtr Caminho;
        public IntPtr Dados;
        public IntPtr Configuracao;
        public IntPtr Ajuda;
        public IntPtr Dependentes;
        public IntPtr Monitor;
        public IntPtr TipoPadrao;
        public IntPtr NomesAnteriores;
        public uint DataBaixa;
        public uint DataAlta;
        public ulong VersaoDoDriver;
        public IntPtr Fabricante;
        public IntPtr Endereco;
        public IntPtr Equipamento;
        public IntPtr Fornecedor;
        public IntPtr Processador;
        public IntPtr Instalacao;
        public IntPtr Perfis;
        public IntPtr Inf;
        public uint Atributos;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "OpenPrinterW")]
    private static extern bool OpenPrinter(string nome, out IntPtr fila, IntPtr padroes);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr fila);

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "StartDocPrinterW")]
    private static extern int StartDocPrinter(IntPtr fila, int nivel, [In] Documento documento);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr fila);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr fila);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr fila);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr fila, byte[] bytes, int quantos, out int escritos);

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "GetPrinterW")]
    private static extern bool GetPrinter(IntPtr fila, int nivel, IntPtr memoria, int tamanho, out int preciso);

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "GetPrinterDriverW")]
    private static extern bool GetPrinterDriver(IntPtr fila, string ambiente, int nivel, IntPtr memoria, int tamanho, out int preciso);

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "EnumJobsW")]
    private static extern bool EnumJobs(IntPtr fila, int primeiro, int quantos, int nivel, IntPtr memoria, int tamanho, out int preciso, out int vieram);

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "EnumPrintersW")]
    private static extern bool EnumPrinters(int quais, string servidor, int nivel, IntPtr memoria, int tamanho, out int preciso, out int quantas);
}
