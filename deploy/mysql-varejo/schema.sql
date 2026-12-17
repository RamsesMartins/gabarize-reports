SET NAMES utf8mb4;
USE varejo;

CREATE TABLE lojas (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(80) NOT NULL,
  cidade VARCHAR(60) NOT NULL,
  uf CHAR(2) NOT NULL,
  tipo ENUM('hipermercado','supermercado','express') NOT NULL,
  inaugurada_em DATE NOT NULL
);
CREATE TABLE categorias (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(60) NOT NULL,
  departamento VARCHAR(40) NOT NULL,
  INDEX (departamento)
);
CREATE TABLE fornecedores (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(100) NOT NULL,
  cnpj CHAR(18) NOT NULL,
  cidade VARCHAR(60) NOT NULL,
  uf CHAR(2) NOT NULL
);
CREATE TABLE produtos (
  id INT PRIMARY KEY AUTO_INCREMENT,
  sku VARCHAR(20) NOT NULL UNIQUE,
  nome VARCHAR(120) NOT NULL,
  categoria_id INT NOT NULL,
  fornecedor_id INT NOT NULL,
  preco_custo DECIMAL(10,2) NOT NULL,
  preco_venda DECIMAL(10,2) NOT NULL,
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  FOREIGN KEY (categoria_id) REFERENCES categorias(id),
  FOREIGN KEY (fornecedor_id) REFERENCES fornecedores(id)
);
CREATE TABLE clientes (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(100) NOT NULL,
  cpf CHAR(14) NOT NULL,
  cidade VARCHAR(60) NOT NULL,
  uf CHAR(2) NOT NULL,
  data_cadastro DATE NOT NULL,
  fidelidade TINYINT(1) NOT NULL DEFAULT 0
);
CREATE TABLE funcionarios (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(100) NOT NULL,
  cargo VARCHAR(40) NOT NULL,
  loja_id INT NOT NULL,
  data_admissao DATE NOT NULL,
  salario DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (loja_id) REFERENCES lojas(id)
);
CREATE TABLE vendas (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  loja_id INT NOT NULL,
  cliente_id INT NULL,
  funcionario_id INT NOT NULL,
  data_hora DATETIME NOT NULL,
  forma_pagamento VARCHAR(30) NOT NULL,
  desconto DECIMAL(10,2) NOT NULL DEFAULT 0,
  total DECIMAL(12,2) NOT NULL,
  INDEX (data_hora), INDEX (loja_id, data_hora), INDEX (cliente_id),
  FOREIGN KEY (loja_id) REFERENCES lojas(id),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id)
);
CREATE TABLE itens_venda (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  venda_id BIGINT NOT NULL,
  produto_id INT NOT NULL,
  quantidade DECIMAL(10,3) NOT NULL,
  preco_unitario DECIMAL(10,2) NOT NULL,
  desconto DECIMAL(10,2) NOT NULL DEFAULT 0,
  INDEX (venda_id), INDEX (produto_id),
  FOREIGN KEY (venda_id) REFERENCES vendas(id),
  FOREIGN KEY (produto_id) REFERENCES produtos(id)
);
CREATE TABLE estoque (
  loja_id INT NOT NULL,
  produto_id INT NOT NULL,
  quantidade INT NOT NULL,
  estoque_minimo INT NOT NULL,
  PRIMARY KEY (loja_id, produto_id),
  FOREIGN KEY (loja_id) REFERENCES lojas(id),
  FOREIGN KEY (produto_id) REFERENCES produtos(id)
);

-- usuário somente leitura, como o TI cadastraria no Gabarize
CREATE USER 'gz_ro'@'%' IDENTIFIED BY 'gz_ro_pass';
GRANT SELECT ON varejo.* TO 'gz_ro'@'%';
